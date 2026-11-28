# 博客浏览量 Worker

`blog-views` 在 `views.chenxiaosheng.com` 上运行。D1 保存整站 PV、文章 PV 和按 UTC 日期去重的累计 UV。Pelican 每次构建生成已发布文章清单，前端继续把静态 seed 与真实文章 PV 相加。

| 请求 | 行为 |
| --- | --- |
| `POST /v/count` | 接收 `text/plain` 文章 slug 或空正文，返回 `{pv, uv, articlePv?}`，整站和文章的有效浏览量在同一事务中更新 |
| `GET /v/site` | 兼容旧页面，缓存并返回整站 `{pv, uv}` |
| `GET /v/<slug>` | 兼容旧页面，缓存并返回 `{pv}` |
| `GET /robots.txt` | 声明计数域禁止抓取 |

写入只接受 `https://www.chenxiaosheng.com` 来源，每个来源 IP 在每个 Cloudflare 地点最多接受约 30 次写入请求／60 秒。已识别的爬虫和无效请求在访问 D1 前被拒绝。UV 只存带盐的日哈希，定时任务清理过期哈希，已累计的 UV 数保持不变。计数服务不可用时返回 503，页面正文可独立显示。

## 开发和部署

在 `worker/` 下运行。现有 Worker 的 `SALT_SECRET` 应保持原值，使切换当天已存在的日哈希继续去重。本地可以在 `.dev.vars` 使用独立的测试值。

```bash
npm install
npx tsc --noEmit
npx wrangler d1 migrations apply DB --local
npx wrangler dev
```

```bash
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy
```

Pages 由 `source` 分支的 Actions 工作流发布。它生成的 `/theme/data/published-slugs.json` 会由 Worker 短暂缓存。协议首次升级时先切换 Worker，再发布使用 `POST /v/count` 的页面。

## 从旧 KV 切换

1. 确认上一 UTC 日的 UV 归档已完成。发布带 `--var COUNTS_PAUSED:freeze` 的 D1 Worker，先停掉旧写入和定时归档。确认计数路由返回 503 后，从旧 KV 导出累计数据。
2. 将 `export_legacy_counts.py` 的 `--manifest` 指向 Pelican 构建结果的 `published-slugs.json`。指定 `--account`、`--namespace`、切换时的 `--utc-day` 和仓库外的新 `--output` 文件。SQL 包含现有文章 PV、整站 PV、已归档 UV 及当日哈希，不提交到仓库。
3. 用 `npx wrangler d1 execute DB --remote --file <import.sql>` 导入。核对累计值和当前日哈希数量后，执行正常部署恢复计数。确认旧 GET 保持只读。保留旧命名空间用于核对历史值。迁移完成后可用 `--var COUNTS_PAUSED:true` 暂停写入并提供现有统计。

## 计数域的边缘拦截

具有 Zone WAF 写权限时，可对以下表达式配置 **Block**，在请求抵达 Worker 前挡住已识别的爬虫。该规则只覆盖计数域的 API，主站规则由 Pelican 发布的 `robots.txt` 管理。

```text
http.host eq "views.chenxiaosheng.com" and starts_with(http.request.uri.path, "/v/") and cf.client.bot
```
