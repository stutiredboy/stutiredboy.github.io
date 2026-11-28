Title: 记一次博客 Worker KV 被写爆的排查与迁移
Date: 2026-11-28 11:30:00
Tags: cloudflare, worker, d1, kv, blog
Slug: cf-worker-kv-quota-exhausted-migrate-to-d1
Summary: 今年 4 月给静态博客加了一套 Cloudflare Worker + KV 的浏览量计数，本以为个人小站每天 1,000 次写入绰绰有余，最近还是被写爆了。记录一下排查过程、顺藤摸瓜查到的 Bytespider 流量，以及最终收紧入口并迁到 Cloudflare D1 的做法。

今年 4 月给博客翻新主题时，顺手用 Cloudflare Worker 搭了一套浏览量统计，后端存储直接选了 Workers KV（过程见[用 Cloudflare Worker + KV 给静态博客加一个浏览量计数](/posts/2026-04-19/pageview-counter-with-cf-worker-kv.html)）。当时觉得自己这只是个访问量很小的个人博客，KV 免费档每天 1,000 次写入怎么也够用了，结果没过多久还是被打脸了：最近发现 KV 的写配额直接被写爆了。

好在博客正文是静态页面，直接托管在 GitHub Pages 上，原代码里也做了兜底——KV 写入报错时会返回 0，所以站点正常阅读完全不受影响。但看着统计配额天天见底总不是办法，还是得查清楚到底是怎么写爆的，顺便把方案彻底理顺。

## 先看看原来是怎么写的

查线上数据之前，先回头翻了一遍当时写的 Worker 代码和前端脚本。不看不要紧，光看代码本身就能发现几个埋得挺深的问题：

1. 正常打开一篇文章，就会触发 2 到 3 次 KV 写入。原来的前端脚本在页面加载时会分别请求 `/v/site` 和 `/v/<slug>` 两个接口：前者对 `site:pv` 做一次读改写，后者对 `pv:<slug>` 做一次读改写；如果这个 IP 是当天第一次访问，还要再写一条 `uv_today:<YYYYMMDD>:<hash>`。按 KV 免费档每天 1,000 次写入来算，如果访问的都是文章页，大约 333 次新 IP 访问或者 500 次重复 IP 访问就会耗尽额度。除此之外，每次请求 `/v/site` 还会调用 `list()` 统计当天有多少个 UV 键，而 `list()` 在免费档里同样只有每天 1,000 次限额。
2. 计数入口基本处于不设防状态。当时只在返回响应时加了 `Access-Control-Allow-Origin`，却忽略了一件很基础的事：CORS 限制的是浏览器脚本能否读取响应，并不会阻止请求落到后端，更何况当时的 `withCors` 是在写完 KV 之后才加的。顺手拿本地脚本测了一下，不带 `Origin` 的 `HEAD` 请求、第三方域名的 `OPTIONS` 预检，甚至随便拼一个根本不存在的路径 `/v/not-a-known-post`，都会直接穿透进去完成 KV 写入。
3. 整站 PV 集中在 `site:pv` 这一个键上反复读改写。KV 对单个键本身有每秒 1 次的写入限制，而且是最终一致模型，并发稍微高一点，丢计数几乎是难免的。

贴一段旧版 `worker/src/index.ts` 的路由分发逻辑，问题一目了然：

```typescript
if (path === "/v/site") {
    return withCors(await handleSite(request, env), origin);
}

if (path.startsWith("/v/")) {
    const slug = path.slice(3);
    if (!SLUG_RE.test(slug)) {
        return withCors(json({ error: "invalid slug" }, 400), origin);
    }
    return withCors(await handleSlug(slug, env), origin);
}
```

既没校验 HTTP 方法，也没校验 `Origin` 和文章是否存在，只要路径长得像 `/v/xxx` 就直接往 KV 里写。当年写完跑通就上线了，确实想得太简单了。

## 查线上数据：谁把配额吃掉了？

代码有漏洞只是前提，这次突然写爆到底是谁触发的，还是得看生产数据。通过本地已登录的 `wrangler` 拿到凭据，调 Cloudflare 的 GraphQL Analytics API，把最近几天的 KV 操作记录（`kvOperationsAdaptiveGroups`）和计数子域 `views.chenxiaosheng.com` 的请求明细（`httpRequestsAdaptiveGroups`）拉出来对照了一下。

KV 免费档的日配额按 UTC 自然日计算（对应北京时间每天 08:00 重置）。拉出来的三天数据如下：

| KV 配额日（UTC） | `/v/*` 请求数 | Bytespider 请求数 | KV 写入指标 |
|---|---:|---:|---:|
| 2026-11-25 | 63 | 12 | 108 |
| 2026-11-26 | 1,272 | 661（约 52%） | 1,123 |
| 2026-11-27 | 965 | 475（约 49%） | 1,112 |

顺着时间线再往下细看，基本就能对上号了：

1. 11 月 26 日这个配额日，最后一批 KV 写入出现在北京时间 27 日 02:20；到了 11 月 27 日这个配额日，北京时间 16:10 之后就再也没有新的写入记录了。但在写入停止之后，KV 的读操作和 `list` 操作依然在继续，直到次日 08:00 重置才恢复。虽然 Cloudflare Analytics 的采样指标和计费计数口径略有出入，这里也没有抓到 KV 返回的 429 明细，不过这个「写停了、读还在」的走势已经和日写配额耗尽高度吻合。
2. 28 日 08:05 左右还出现了一次约 381 次 `delete` 的峰值，这和每天定时归档并删除前一天 `uv_today` 键的 Cron 任务正好对得上。
3. 至于突然冒出来的上千次 `/v/*` 请求，有一半左右都带着同一个 User-Agent：`Bytespider`。

### 顺便吐槽一下 Bytespider

查了一下 Cloudflare 的爬虫目录，Bytespider 是字节跳动（ByteDance）运营的爬虫，官方目录里将其归类为 AI 爬虫（用于模型训练或检索抓取的自动化程序；有意思的是，在请求明细里 Cloudflare 大多把它标成了 `Search Engine Crawler`）。

说实在的，看到这个结果还是有点无奈的。我这里只是一个很小的个人站点，拢共也就五十几篇文章，平时写点工作排查记录和学习笔记，更新频率也不算高。天天过来不停地抓，连页面上的统计接口都不放过，真不知道在爬些什么——既把我这点免费 KV 配额霍霍完了，两边服务器来来回回空转，纯属浪费能源。

现有监控数据没法直接区分 Bytespider 是抓正文时执行了页面里的 JS，还是直接拿着统计 URL 去请求接口，但无论哪种情况，把计数接口和爬虫规则都收紧都是躲不开的。

## 怎么改：收紧入口，把存储迁到 D1

理清原因之后，改动主要围绕两件事：一是把不适合高频写入的 KV 换成 D1 并合并前端请求，二是把计数入口的校验漏洞补上，顺带更新 `robots.txt`。

### 为什么选 Cloudflare D1

一开始也想过要不要留在 KV 里「省着用」，比如把前端两次请求合并成一次，或者加一层缓存。但算了一下账，哪怕合并成一次请求，每次访问照样要写站点 PV、文章 PV 和当天 UV 键，单键每秒 1 次的写入限制和并发丢计数的问题依然解决不了。

所以干脆迁到了 Cloudflare D1（Cloudflare 提供的基于 SQLite 的托管关系型数据库服务）。相比 KV，它有几个明显合适的地方：

1. 免费档每天提供 **10 万行写入和 500 万行读取**，对个人博客来说空间宽裕得多，日常计数链路的 KV 读、写、列表、删除操作可以全部降为 0。
2. 支持标准的 SQL 事务与 `batch` 批处理，PV 直接用 `pv = pv + 1` 做原子增量，不再有读改写丢计数的问题。
3. UV 去重可以用联合主键配合触发器直接落表，不需要再每次请求都去 `list()` 扫描当天的全部访客键。

说到这里也顺便给 Cloudflare 点个赞。对这位「赛博菩萨」一直挺有好感的，从 DNS、Workers、KV 到 D1 和限流，免费档给的额度都很实在，让个人站长和个人开发者一分钱都不用花就能把不少基础设施能力直接跑起来，平时折腾点小站或小工具着实省心。

表结构很简单，三张表加一个触发器（`worker/migrations/0001_create_view_counters.sql`）：

```sql
CREATE TABLE site_stats (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    pv INTEGER NOT NULL CHECK (pv >= 0),
    uv INTEGER NOT NULL CHECK (uv >= 0)
) STRICT;

INSERT INTO site_stats (id, pv, uv) VALUES (1, 0, 0);

CREATE TABLE article_views (
    slug TEXT PRIMARY KEY,
    pv INTEGER NOT NULL CHECK (pv >= 0)
) STRICT, WITHOUT ROWID;

CREATE TABLE daily_visitors (
    day TEXT NOT NULL CHECK (length(day) = 8 AND day NOT GLOB '*[^0-9]*'),
    visitor_hash TEXT NOT NULL CHECK (length(visitor_hash) = 64 AND visitor_hash NOT GLOB '*[^0-9a-f]*'),
    PRIMARY KEY (day, visitor_hash)
) STRICT, WITHOUT ROWID;

CREATE TRIGGER count_new_visitor
AFTER INSERT ON daily_visitors
BEGIN
    UPDATE site_stats SET uv = uv + 1 WHERE id = 1;
END;
```

这个触发器的好处是逻辑干净：往 `daily_visitors` 插 `(day, visitor_hash)` 时带上 `ON CONFLICT(day, visitor_hash) DO NOTHING`，当天首次出现的访客会触发 `uv + 1`，同一天重复访问则什么也不做。每天零点过五分的 Cron 任务只需要分批清理超过两天的 `daily_visitors` 旧记录，累计 UV 已经在首次写入时落库，清理不会影响总数。

### 合并请求与入口校验

接口层面把读写彻底拆开：

1. 前端 `views.js` 改成只发一次 `POST /v/count`（`Content-Type: text/plain`）。非文章页发空正文，文章页把当前文章的 `slug` 放进请求体，Worker 在一个 `db.batch()` 里同时更新整站 PV、当日 UV 与文章 PV，并返回 `{ pv, uv, articlePv }`。老文章的静态 seed 依旧保留在前端叠加，不混进数据库。
2. 原来的 `GET /v/site` 和 `GET /v/<slug>` 保留下来，但改成纯只读接口，并加上 60 秒的边缘缓存（`caches.default`），兼容旧页面或手动查看，不会再触发任何数据库写入。

在请求真正碰到 D1 之前，Worker 会依次做几项检查，任一项不通过就直接返回错误：

1. 爬虫拦截：优先检查 Cloudflare 运行时注入的 `request.cf.verifiedBotCategory` 和 `botManagement.verifiedBot`，同时用正则兜底匹配常见的爬虫 User-Agent（包括 `Bytespider`、`GPTBot`、`ClaudeBot`、`Claude-Agent`、`Perplexity`、`meta-externalagent` 等），命中直接返回 `403`。
2. 方法与来源校验：写接口只允许 `POST`；校验 `Origin` 必须严格等于 `https://www.chenxiaosheng.com`，检查 `Sec-Fetch-Site`、`Content-Type: text/plain`，并限制请求体不超过 256 字节（超限返回 `413`）。其它诸如 `HEAD` 一类的请求直接返回 `405`。
3. 按 IP 限流：在 `wrangler.toml` 里挂上 Worker 的 Rate Limiting 绑定（`COUNT_LIMIT`），按当天加盐后的访客哈希限流，每 60 秒最多允许 30 次写入，超限返回 `429`。
4. 已发布文章白名单：给 Pelican 补了一个二十来行的小插件 `plugins/published_slugs.py`，每次构建站点时自动导出所有已发布文章的 `slug` 清单到 `/theme/data/published-slugs.json`。Worker 侧拉取并缓存这份清单（TTL 120 秒），遇到清单里没有的 `slug` 直接返回 `404`，防止被随便构造 URL 把 `article_views` 表写脏。

核心的写入与校验路径在 `worker/src/index.ts` 里大概长这样（节选）：

```typescript
const statements = [
    db.prepare(`INSERT INTO daily_visitors (day, visitor_hash) VALUES (?1, ?2)
        ON CONFLICT(day, visitor_hash) DO NOTHING`).bind(day, hash),
    db.prepare("UPDATE site_stats SET pv = pv + 1 WHERE id = 1"),
];
if (slug) {
    statements.push(
        db.prepare(`INSERT INTO article_views (slug, pv) VALUES (?1, 1)
            ON CONFLICT(slug) DO UPDATE SET pv = pv + 1`).bind(slug),
        db.prepare(`SELECT pv, uv, (SELECT pv FROM article_views WHERE slug = ?1) AS articlePv
            FROM site_stats WHERE id = 1`).bind(slug),
    );
} else {
    statements.push(db.prepare("SELECT pv, uv FROM site_stats WHERE id = 1"));
}
const results = await db.batch<Counts>(statements);
```

### 更新 `robots.txt`

借着这次机会，也顺手把 `robots.txt` 理了一下。之前主站的 `robots.txt` 里只剩一条指向旧域名的 Sitemap，对各类爬虫基本没做约束。

既然还希望保留 Google 和 Bing 的正常搜索收录，主站 `content/extra/robots.txt` 改成显式放行 `Googlebot` 和 `bingbot`，对其余常见抓取器以及默认 `User-agent: *` 全部禁止，并把 Sitemap 修正为当前域名：

```text
User-agent: Googlebot
User-agent: bingbot
Allow: /

User-agent: Amazonbot
User-agent: Applebot-Extended
User-agent: Bytespider
User-agent: CCBot
User-agent: ChatGPT-User
User-agent: Claude-Agent
User-agent: Claude-SearchBot
User-agent: Claude-User
User-agent: ClaudeBot
User-agent: Google-Extended
User-agent: GoogleOther
User-agent: GPTBot
User-agent: meta-externalagent
User-agent: OAI-SearchBot
User-agent: Perplexity-User
User-agent: PerplexityBot
Disallow: /

User-agent: *
Disallow: /

Sitemap: https://www.chenxiaosheng.com/sitemap.xml
```

另外，计数子域 `views.chenxiaosheng.com/robots.txt` 是独立主机名，主站的规则管不到它，所以在 Worker 里给 `/robots.txt` 单独返回了全禁止规则：

```text
User-agent: *
Disallow: /
```

需要说明一下局限：`robots.txt` 只是抓取声明，能不能生效取决于对方守不守规矩。目前博客主站 `www.chenxiaosheng.com` 直接指向 GitHub Pages，没有走 Cloudflare 代理，加上博客源码仓库本身也是公开的，真正无视 `robots.txt` 的爬虫照样能抓到正文。这次改动主要是先把计数子域护住（`views.chenxiaosheng.com` 本身就在 Cloudflare 上）。

## 数据迁移与上线验证

因为线上已经积累了几个月的浏览量，切存储的时候不想从零重算，也不希望导入脚本重跑时把历史数据叠加两遍。整个切换分四步走完：

1. 先给 Worker 推一个带 `COUNTS_PAUSED=freeze` 的过渡版本，暂停旧 KV 的计数写入和定时归档，确保导出期间数值不再变化。连导出两份 SQL 文件用 `cmp` 比对完全一致，确认快照已经静止。
2. 通过 `worker/scripts/export_legacy_counts.py` 从 KV 拉出基线数据——冻结时整站 PV 为 **14,240**、累计 UV 为 **12,301**（包含 11 月 28 日 UTC 当天已经登记的 9 个访客哈希），以及 **55 篇文章**各自的 PV。生成的导入 SQL 里加了一张 `legacy_counts_import` 标记表，所有插入和更新都带 `NOT EXISTS (SELECT 1 FROM legacy_counts_import WHERE id = 1)` 条件。导入后特意重跑了一遍，确认第二次写入为 0 行，且生产库里的整站数值、55 篇文章 PV 和当日哈希与快照逐条吻合。
3. 正式部署连接 D1 的 Worker，检查线上版本的资源绑定，确认原有的 KV 绑定 `VIEWS` 已经彻底移除，只保留 `DB`、`COUNT_LIMIT` 和 `SALT_SECRET`。随后推送前端代码、Pelican 插件和 `robots.txt`，等待 GitHub Actions 完成 GitHub Pages 发布。
4. 上线后做了一轮黑盒与浏览器实测：
   - 用本地 Chromium 打开线上文章页，确认只发出了 1 次 `POST /v/count` 请求；整站 PV 从 `14,240` 变为 `14,241`，同日 UV 维持 `12,301` 不变，测试文章的 PV 从 `177` 增至 `178`。
   - 构造异常与爬虫请求做测试：`Bytespider` 和 `Claude-Agent` 均返回 `403`；非本站 `Origin` 返回 `403`；`HEAD /v/site` 返回 `405`；不存在的文章 slug 返回 `404`；超过 256 字节的请求体返回 `413`。
   - 旧接口 `GET /v/site` 和 `GET /v/<slug>` 仍然可读，返回带缓存头的累计数字；主站和计数子域的 `robots.txt` 均返回预期规则。

至此，计数服务从 KV 切到 D1 的迁移完成，日常计数的 KV 操作量直接降为 0。

## 小结

折腾完这一轮，简单记几点教训和后续可调整的地方：

1. Cloudflare Workers KV 主要适合「读多写少、允许最终一致」的配置与缓存场景，用来做逐请求的实时计数器并不合适。哪怕是个人小站，遇上几轮爬虫也很容易撞到免费档每天 1,000 次写入和列表上限，这类需要频繁增量更新的小统计，直接上 D1 会省心很多。
2. 公开接口不能把 CORS 当成访问控制。CORS 管的是浏览器能不能读返回值，拦不住请求落库；方法限制、来源校验、合法参数白名单和限流都应该放在访问存储之前。
3. `robots.txt` 只能防君子，且主站目前由 GitHub Pages 直出。如果后续发现异常抓取确实影响较大，再考虑把主站域名也接入 Cloudflare 代理并启用边缘拦截，这里暂不展开。

## 参考文档

1. [Cloudflare Workers KV Pricing](https://developers.cloudflare.com/kv/platform/pricing/)
2. [Cloudflare Workers KV Limits](https://developers.cloudflare.com/kv/platform/limits/)
3. [Cloudflare D1 Pricing](https://developers.cloudflare.com/d1/platform/pricing/)
4. [Cloudflare Workers Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
5. [Cloudflare AI Crawl Control - Bots](https://developers.cloudflare.com/ai-crawl-control/reference/bots/)
6. [RFC 9309: Robots Exclusion Protocol](https://www.rfc-editor.org/rfc/rfc9309.html)
