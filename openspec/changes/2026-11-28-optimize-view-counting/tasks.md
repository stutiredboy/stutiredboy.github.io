## 1. 计数服务

- [x] 1.1 添加 D1 schema，持久化站点 PV 与累计 UV、按 slug 的文章 PV 以及 UTC 日内去重标记。
- [x] 1.2 实现 `POST /v/count` 与短缓存只读 GET，确认单次计数事务的原子性和成功响应结构。
- [x] 1.3 实现生产 Origin、方法、内容类型、正文大小、发布 slug、已识别爬虫和按 IP 限流校验，验证拒绝路径无数据库操作。
- [x] 1.4 添加有界去重记录清理与计数异常观测，确认清理不影响累计值。

## 2. Pelican 与抓取规则

- [x] 2.1 让 Pelican 发布包含实际已发布文章的 slug 清单，验证旧文章的大小写、点号和下划线完整，新增文章在 Worker 刷新清单后可计数。
- [x] 2.2 让生产页面用一次计数 POST 更新页脚和文章统计，保留静态 seed 叠加、失败隐藏与本地预览无计数效果。
- [x] 2.3 更新主站 `robots.txt`，确认 Googlebot、Bingbot、默认拒绝及规范 sitemap，添加计数域独立的全拒绝 `robots.txt`。

## 3. 本地验收与生产迁移

- [x] 3.1 构建 Pelican 并运行 Worker 本地或隔离验收，覆盖并发、同日重复访客、UTC 日切、清理、错误和旧 GET 只读行为。
- [x] 3.2 创建生产 D1、应用 schema，确认生产 KV 命名空间和目标 D1，再冻结旧 Worker 的 GET 写入和 UV 归档。
- [x] 3.3 导出真实累计 PV、已归档 UV 与仍在 TTL 内的 visitor 哈希，核对未归档数据，导入并验证重复执行不会叠加历史值。保留独立的文章 seed。
- [x] 3.4 部署使用 D1 的 Worker，确认无活动 KV 绑定，验证旧 GET 可读和新 POST 校验，然后通过 CI 发布 Pelican。
- [x] 3.5 验证生产文章、页脚、旧 GET、计数延续和两个 `robots.txt`。权限允许时启用并验证 Cloudflare 上按主机和路径限定的边缘控制，记录可用范围与验证结果。

## 生产验收

- 冻结时站点 PV 为 14,240、累计 UV 为 12,301，含 11 月 28 日 UTC 已登记的 9 个 UV。55 篇文章的真实计数与冻结快照逐条一致，重复导入写入 0 行。
- [GitHub Pages 发布工作流](https://github.com/stutiredboy/stutiredboy.github.io/actions/runs/46101515680) 成功。生产 Chromium 实测一次 POST 后站点 PV 为 14,241，累计 UV 为 12,301，验收文章 PV 从 177 增至 178。旧接口 GET 继续可读。两个域名已返回预期抓取规则。
- Worker 在线上对 Bytespider、Claude-Agent 和不允许的来源返回 403。生产版本只绑定 D1、限流和计数运行配置。现有 Wrangler 凭据缺少 Zone WAF 权限，拦截在 Worker 内执行。主站通过 GitHub Pages 发布 `robots.txt`，域名代理与公开源仓库的可访问性沿用现有配置。
