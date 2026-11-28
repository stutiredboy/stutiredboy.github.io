## Why

公开计数接口每次访问都写 Workers KV，文章页会发两次请求，站点接口还会在请求过程中列举当日访客键。写入配额耗尽时正文仍可访问，但计数会中断或显示为零。

## What Changes

- 将文章 PV、全站 PV 和按 UTC 日期去重的访客量迁入 D1。每个生产页面最多提交一次计数，保留文章历史 seed 的叠加方式。
- **BREAKING** 旧的 `/v/site` 和 `/v/<slug>` GET 端点保留查询能力，停止递增。`POST /v/count` 承担计数，按站点来源、已发布文章、已识别爬虫和请求频率筛选计数请求。
- 保留迁移前的 KV 累计值，核对尚在有效期内的 UTC 当日与昨日 UV，再切换写入入口。
- `www.chenxiaosheng.com` 的抓取规则保留 Googlebot 和 Bingbot 的访问，默认拒绝其他自动抓取，并使用本站的规范 sitemap。计数子域拒绝所有遵守 `robots.txt` 的抓取，对可用的 Cloudflare 边缘控制单独验收。

## Capabilities

### New Capabilities

- `crawler-access`: 主站与计数子域的爬虫声明、可验证的边缘拦截范围。

### Modified Capabilities

- `view-counter-backend`: D1 事务写入、只读兼容端点、请求校验、历史数据迁移与计数开销。
- `view-counter-display`: 单请求计数、历史 seed 展示、失败降级与本地预览行为。

## Impact

- 涉及计数 Worker 与 D1 配置、Pelican 已发布文章清单、`views.js` 和两个主机名的 `robots.txt`。
- Cloudflare Worker 与 Pelican 由不同发布路径部署。先保存并切换数据，再发布依赖新接口的网站前端。
- GitHub Pages 镜像继续公开。抓取声明与 Cloudflare 拦截只覆盖各自管辖的访问入口。
