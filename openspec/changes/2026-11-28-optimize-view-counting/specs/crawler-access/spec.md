## ADDED Requirements

### Requirement: Canonical site crawler policy

The production site SHALL serve a `robots.txt` at `https://www.chenxiaosheng.com/robots.txt` that explicitly permits `Googlebot` and `bingbot`, denies paths for the wildcard crawler group, and points to `https://www.chenxiaosheng.com/sitemap.xml`.

#### Scenario: Search crawler

- **WHEN** Googlebot or bingbot evaluates the canonical site's crawler rules
- **THEN** article paths remain eligible for search crawling and the sitemap points to the canonical hostname

#### Scenario: Crawler outside the allowed groups

- **WHEN** GPTBot, ClaudeBot, or another standards-compliant crawler with no allowed matching group evaluates the canonical site's crawler rules
- **THEN** the rules disallow all paths for that crawler

### Requirement: Counter hostname crawler policy

The Worker SHALL serve a public `robots.txt` at `https://views.chenxiaosheng.com/robots.txt` with `User-agent: *` and `Disallow: /`. The request MUST perform zero D1 and KV operations.

#### Scenario: Counter endpoint crawler discovery

- **WHEN** a crawler fetches `robots.txt` from the counter hostname
- **THEN** it receives a valid text policy disallowing all crawling without invoking the counting path

### Requirement: Scope edge crawler mitigation to protected hosts

When the Cloudflare account supports edge controls, the rollout SHALL scope crawler or rate-limit controls to the intended Cloudflare-proxied host and paths and verify the effect separately from the robots policy. The rollout SHALL preserve ordinary reader access and eligible Google/Bing crawling of the canonical site. GitHub Pages mirrors remain public and DNS changes require independent review.

#### Scenario: Edge controls supported

- **WHEN** suitable Cloudflare permissions and plan features are available
- **THEN** targeted requests are blocked or limited in the intended scope while ordinary production access and allowed search crawling continue

#### Scenario: Edge controls unavailable

- **WHEN** the current Cloudflare permission or plan prevents applying or verifying the intended controls
- **THEN** the rollout reports the unavailable control and verifies the published robots policies and Worker gates independently
