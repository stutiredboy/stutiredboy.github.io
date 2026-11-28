## Context

旧前端在所有页面调用 `/v/site`，文章页另调用 `/v/<slug>`。站点路径每次读写 `site:pv`，读取历史 UV 与当日 IP 哈希键，再列举当日全部 UV 键。Workers KV 的免费档每日提供 1,000 次写入和 1,000 次列表调用，对同一个键还有每秒一次的写入限制。PV 的读改写也会在并发时丢失增量。

## Goals / Non-Goals

### Goals

- 保存全站 PV、文章 PV 和现有 UV 口径，正常页面只提交一次请求，计数路径的 KV 读、写、列表和删除用量均降为零。
- 正文始终可读。计数失败时隐藏尚未展示的统计，保留已渲染的有效数字。
- 让旧页面和已有客户端仍可读取公开统计。让已识别的爬虫、错误来源和超频请求提前退出。

### Non-Goals

- 站点正文继续公开。GitHub Pages 镜像继续由 GitHub 发布。DNS 变更另行评估。
- UV 沿用 UTC 日内按 IP 去重的口径。同一 IP 在不同日期的访问会分别累计。文章 seed 保留现有估算口径。

## Decisions

### 由 D1 持久化累计值

站点表保存一个 PV、UV 汇总行，文章表按发布 slug 保存独立 PV，当日 UV 表以 UTC 日和加盐 IP 哈希作为唯一键。每次通过校验的请求在 D1 的同一事务内增加站点 PV，按条件增加文章 PV，插入当日首次出现的哈希并同步增加累计 UV。已有哈希的请求照常增加 PV。查询结果让前端直接使用这次事务的累计值。UTC 日清理任务只删除到期的去重记录，累计 UV 已在首次接收时写入。

D1 免费档每天提供 100,000 行写入和 5,000,000 行读取。索引和过期删除同样纳入行写入监测，事务批处理合并数据库往返。保留 KV 并增加缓存会保留同一键写入及并发问题。Analytics Engine 的保留期和采样适合趋势分析，公开的长期累计值需要另存。 [D1 用量计量](https://developers.cloudflare.com/d1/platform/pricing/) · [KV 一致性](https://developers.cloudflare.com/kv/concepts/how-kv-works/) · [Analytics Engine 限制](https://developers.cloudflare.com/analytics/analytics-engine/limits/)

### 分离计数写入与读取

生产页面用一次 `POST /v/count` 发送 `text/plain` 正文，非文章页发送空正文，文章页发送发布 slug。响应为 `{pv, uv, articlePv?}`，计数响应使用 `no-store`。旧 `GET /v/site` 和 `GET /v/<slug>` 从 D1 读取可缓存的累计数字。`GET`、`HEAD`、预检和探针不会修改计数；缓存只用于读取响应。前端仅在规范生产站点提交，现有静态文章 seed 在前端叠加一次。

### 尽早拒绝无效计数

写入前检查方法、内容类型、正文大小、精确生产 `Origin`、已识别爬虫、发布文章清单和按 IP 的限流。Pelican 随发布产出文章 slug 清单，Worker 在请求间复用有期限的清单。清单不可用且没有有效缓存时拒绝文章计数，避免创建任意 slug。Cloudflare 的已验证爬虫类别在运行时可用时参与判定，已知机器人 UA 作为应用层补充。浏览器 `Origin` 是请求校验条件，面向公开网络的限流还需考虑伪装客户端。Cloudflare 的边缘限流按位置近似执行。 [Worker 限流](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)

### 按主机名发布抓取规则

主站 `robots.txt` 单独允许 Googlebot 与 Bingbot，`User-agent: *` 禁止抓取，并指向 `https://www.chenxiaosheng.com/sitemap.xml`。计数主机独立返回 `User-agent: *` 和 `Disallow: /`。对忽略抓取声明的客户端，在权限和套餐允许时启用覆盖指定主机与路径的 Cloudflare 管控，并验证 Google/Bing 搜索抓取和普通读者访问。现有其他入口，包括 GitHub Pages，受各自的站点和托管配置约束。 [Robots Exclusion Protocol](https://www.rfc-editor.org/rfc/rfc9309)

## Risks / Trade-offs

- 旧归档可能在写入累计 UV 后只完成了部分删除。保存旧汇总和仍存在的哈希键，使用归档执行证据核对旧日期是否已包含在基线中，避免把残留键直接整批加回。
- 本地预览、爬虫、非法请求和失败响应均不产生持久化计数。迁移后的计数因此会反映新的采纳规则。
- 主站清单与 Worker 的缓存可能短暂不同步。验收新发布文章可在缓存刷新后被识别，并保留短时间的只读降级路径。
- 数据库或边缘规则异常时，可暂时停止写入口并保留可用的只读统计与正文。恢复写入前验证累计值与路由。

## Migration Plan

1. 创建生产 D1 数据库、应用 schema，确认生产命名空间和 D1 目标。先在本地或隔离环境跑通正常计数、阻断请求、UTC 日切及缓存读取。
2. 冻结旧 Worker 的 GET 写入与 UV 归档，并确认冻结版本已经接管计数主机。尽快导出旧 KV 的站点 PV、已归档 UV、发布文章 PV 和仍在 TTL 内的 UV 哈希键。记录 UTC 切换时刻和数据来源。
3. 依据旧归档执行证据核对 UTC 昨日及当日哈希，导入累计和活跃去重标记。将 seed 留在原有静态资源中。以可重试的方式执行一次性导入，核对基线和存储计数。
4. 部署使用 D1 的 Worker，使旧 GET 只读并保留新 POST 请求能力。确认生产 Worker 没有活动 KV 绑定。随后发布 Pelican 站点及生产文章清单，验证旧 GET、前端、新 POST 校验、计数连续性和两个 `robots.txt`。
5. 如果需要暂停新写入，用只读版本保留旧基线与已接受的 D1 增量。再次切换时从经核对的值恢复，避免并行启用旧 KV 与新 D1 两个写入方。

## Open Questions

- 生产 Cloudflare 账号可用的 AI 抓取、WAF 和限流功能，以权限和规则的现场验证为准。
- 归档残留的计入方式取决于旧 Cron 可查的执行证据。记录能够确认的迁移基线与任何无法确认的历史区间。
