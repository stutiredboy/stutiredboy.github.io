export interface Env {
    DB: D1Database;
    COUNT_LIMIT: RateLimit;
    SALT_SECRET: string;
    COUNTS_PAUSED?: string;
}

type Counts = { pv: number; uv: number; articlePv?: number };

const ALLOWED_ORIGIN = "https://www.chenxiaosheng.com";
const SLUGS_URL = ALLOWED_ORIGIN + "/theme/data/published-slugs.json";
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const CRAWLER_RE = /(?:bot\b|spider\b|crawler\b|slurp\b|chatgpt-user|claude-(?:user|agent)|perplexity-user|meta-external(?:agent|fetcher)|facebookexternalhit|googleother)/i;
const MAX_BODY_BYTES = 256;
const MANIFEST_TTL_SECONDS = 120;
const LEGACY_TTL_SECONDS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const CLEANUP_BATCH_SIZE = 5_000;

let manifest: { slugs: Set<string>; expiresAt: number } | undefined;

export default {
    async fetch(request, env, ctx): Promise<Response> {
        const url = new URL(request.url);
        if (url.pathname === "/robots.txt") {
            if (request.method !== "GET" && request.method !== "HEAD") {
                return json({ error: "method not allowed" }, 405, { Allow: "GET, HEAD" });
            }
            return new Response(request.method === "GET" ? "User-agent: *\nDisallow: /\n" : null, {
                headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
            });
        }
        if (!url.pathname.startsWith("/v/")) {
            return new Response("Not Found", { status: 404 });
        }

        const origin = request.headers.get("Origin");
        if (isCrawler(request)) {
            return withCors(json({ error: "crawler access denied" }, 403), origin);
        }
        try {
            return withCors(await routeCounter(request, url, env, ctx), origin);
        } catch (error) {
            console.error("[views] counter unavailable", error);
            return withCors(json({ error: "counter unavailable" }, 503), origin);
        }
    },

    async scheduled(event, env): Promise<void> {
        if (writesPaused(env)) return;

        // Keep today's and yesterday's UTC buckets. The cumulative UV is independent of them.
        const cutoff = ymd(new Date(event.scheduledTime - DAY_MS));
        await env.DB.prepare(`DELETE FROM daily_visitors WHERE (day, visitor_hash) IN (
            SELECT day, visitor_hash FROM daily_visitors WHERE day < ?1 ORDER BY day, visitor_hash LIMIT ?2
        )`).bind(cutoff, CLEANUP_BATCH_SIZE).run();
    },
} satisfies ExportedHandler<Env>;

async function routeCounter(request: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Response> {
    const countRoute = url.pathname === "/v/count";
    if (countRoute && request.method === "OPTIONS") {
        if (request.headers.get("Origin") !== ALLOWED_ORIGIN) {
            return json({ error: "origin not allowed" }, 403);
        }
        return new Response(null, {
            status: 204,
            headers: {
                "Access-Control-Allow-Methods": "POST",
                "Access-Control-Allow-Headers": "Content-Type",
                "Cache-Control": "no-store",
            },
        });
    }
    if (countRoute && request.method === "POST") {
        return writesPaused(env)
            ? json({ error: "counter paused" }, 503)
            : await recordVisit(request, env);
    }
    if (request.method !== "GET") {
        return json({ error: "method not allowed" }, 405, { Allow: countRoute ? "GET, POST, OPTIONS" : "GET" });
    }
    if (env.COUNTS_PAUSED === "freeze") {
        return json({ error: "counter paused" }, 503);
    }

    const slug = url.pathname.slice(3);
    if (!SLUG_RE.test(slug)) {
        return json({ error: "invalid slug" }, 400);
    }
    if (slug !== "site" && !await isPublished(slug)) {
        return json({ error: "unknown article" }, 404);
    }
    return getLegacyCounts(url, slug, env.DB, ctx);
}

function writesPaused(env: Env): boolean {
    return env.COUNTS_PAUSED === "true" || env.COUNTS_PAUSED === "freeze";
}

async function recordVisit(request: Request, env: Env): Promise<Response> {
    const fetchSite = request.headers.get("Sec-Fetch-Site");
    if (request.headers.get("Origin") !== ALLOWED_ORIGIN
        || (fetchSite !== null && fetchSite !== "same-site" && fetchSite !== "same-origin")) {
        return json({ error: "origin not allowed" }, 403);
    }
    const contentType = request.headers.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase();
    if (contentType !== "text/plain") {
        return json({ error: "expected text/plain" }, 415);
    }

    const ip = request.headers.get("CF-Connecting-IP");
    if (!ip || !env.SALT_SECRET) {
        throw new Error("visitor identity unavailable");
    }
    const day = ymd(new Date());
    const hash = await sha256Hex(`${ip}|${day}|${env.SALT_SECRET}`);
    const { success } = await env.COUNT_LIMIT.limit({ key: hash });
    if (!success) {
        return json({ error: "too many requests" }, 429, { "Retry-After": "60" });
    }

    const slug = await readSlug(request);
    if (slug === null) {
        return json({ error: "body too large" }, 413);
    }
    if (slug && !await isPublished(slug)) {
        return json({ error: "unknown article" }, 404);
    }

    const db = env.DB;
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
    const counts = results.at(-1)?.results[0];
    if (!counts) throw new Error("site stats row missing");
    return json(counts);
}

async function getLegacyCounts(url: URL, slug: string, db: D1Database, ctx: ExecutionContext): Promise<Response> {
    url.search = "";
    const key = new Request(url);
    const cache = caches.default;
    const cached = await cache.match(key);
    if (cached) return cached;

    let counts: { pv: number; uv?: number };
    if (slug === "site") {
        const site = await db.prepare("SELECT pv, uv FROM site_stats WHERE id = 1").first<Counts>();
        if (!site) throw new Error("site stats row missing");
        counts = site;
    } else {
        const article = await db.prepare("SELECT pv FROM article_views WHERE slug = ?1").bind(slug).first<{ pv: number }>();
        counts = article ?? { pv: 0 };
    }
    const response = json(counts, 200, { "Cache-Control": `public, max-age=${LEGACY_TTL_SECONDS}` });
    ctx.waitUntil(cache.put(key, response.clone()).catch(() => console.warn("[views] counter cache write failed")));
    return response;
}

async function isPublished(slug: string): Promise<boolean> {
    if (!manifest || manifest.expiresAt <= Date.now()) {
        const response = await fetch(SLUGS_URL, {
            redirect: "manual",
            cf: { cacheEverything: true, cacheTtlByStatus: { "200": MANIFEST_TTL_SECONDS, "300-599": 0 } },
        });
        if (!response.ok) throw new Error(`slug manifest returned ${response.status}`);
        const slugs: unknown = await response.json();
        if (!Array.isArray(slugs) || slugs.some(value => typeof value !== "string" || value.length === 0)) {
            throw new Error("invalid slug manifest");
        }
        manifest = { slugs: new Set(slugs), expiresAt: Date.now() + MANIFEST_TTL_SECONDS * 1000 };
    }
    return manifest.slugs.has(slug);
}

async function readSlug(request: Request): Promise<string | null> {
    if (!request.body) return "";
    const reader = request.body.getReader();
    const bytes = new Uint8Array(MAX_BODY_BYTES);
    let length = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) return new TextDecoder().decode(bytes.subarray(0, length)).trim();
            if (value.byteLength > MAX_BODY_BYTES - length) {
                await reader.cancel();
                return null;
            }
            bytes.set(value, length);
            length += value.byteLength;
        }
    } finally {
        reader.releaseLock();
    }
}

function isCrawler(request: Request): boolean {
    const cf = request.cf as { verifiedBotCategory?: string; botManagement?: { verifiedBot?: boolean } } | undefined;
    return Boolean(cf?.verifiedBotCategory || cf?.botManagement?.verifiedBot
        || CRAWLER_RE.test(request.headers.get("User-Agent") || ""));
}

function withCors(response: Response, origin: string | null): Response {
    const headers = new Headers(response.headers);
    headers.set("Vary", "Origin");
    if (origin === ALLOWED_ORIGIN) headers.set("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
    return new Response(response.body, { status: response.status, headers });
}

function json(body: unknown, status = 200, extraHeaders?: HeadersInit): Response {
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (extraHeaders) new Headers(extraHeaders).forEach((value, key) => headers.set(key, value));
    return Response.json(body, { status, headers });
}

function ymd(date: Date): string {
    return date.toISOString().slice(0, 10).replaceAll("-", "");
}

async function sha256Hex(input: string): Promise<string> {
    const bytes = new TextEncoder().encode(input);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
