## ADDED Requirements

### Requirement: Single counting endpoint

Worker SHALL accept page views at `POST /v/count`. The request body MUST be `text/plain`, either empty for a site-only view or containing one published article slug. On success the Worker SHALL return JSON `{pv, uv}` with `articlePv` also present for article views, plus `Cache-Control: no-store`. The request MUST commit its eligible site, article, and visitor changes in a single D1 transaction. A storage failure MUST NOT publish a successful zeroed counter or leave partial increments from that request.

#### Scenario: Non-article view

- **WHEN** the Worker accepts a production `POST /v/count` with an empty body
- **THEN** site PV increases by one, UV follows the daily deduplication rule, and the response has no `articlePv` field

#### Scenario: Article view

- **WHEN** the Worker accepts a production `POST /v/count` with a published article slug
- **THEN** site PV and the selected article PV increase by one and the response contains the updated `pv`, `uv`, and `articlePv`

#### Scenario: Concurrent views

- **WHEN** several accepted requests increment the same article concurrently
- **THEN** each committed request contributes one increment to article and site PV, and the same visitor on the same UTC day contributes at most one UV

#### Scenario: Transaction failure

- **WHEN** D1 fails while applying an accepted request
- **THEN** no partial change from that transaction is committed and the result is not presented as a valid current count

### Requirement: Reject automated and excessive writes

Worker SHALL check available Cloudflare verified-bot classification and known crawler User-Agent values before storing a count. Worker SHALL apply a per-IP rate limiter to count submissions. These rejection paths MUST perform zero D1 and KV operations, and logging or storage of visitor identifiers MUST NOT include raw IP addresses.

#### Scenario: Known crawler

- **WHEN** a count request is classified as a crawler or matches a known crawler User-Agent
- **THEN** it produces zero counter reads and writes in D1 and KV

#### Scenario: Rate limit

- **WHEN** the rate limiter denies a count request
- **THEN** the request receives an HTTP 429 response and performs zero D1 and KV operations

### Requirement: Expire visitor deduplication records

The Worker SHALL keep the current UTC day deduplication records and remove expired visitor hashes through a bounded scheduled cleanup with a two-day retention window. Cleanup MUST NOT change the cumulative UV value or store raw IP addresses.

#### Scenario: Cleanup of expired records

- **WHEN** the scheduled task removes expired visitor hashes while there are current UTC-day records
- **THEN** current records continue to deduplicate same-day visits and the accumulated UV is unchanged

### Requirement: Counter history survives cutover

The migration SHALL freeze old KV increment and archival paths before capturing and importing existing cumulative article PV, site PV, and archived UV. The migration SHALL reconcile eligible unarchived visitor hashes with the archived baseline and preserve active deduplication for the current UTC day. Imports MUST be safe to repeat without adding the baseline twice. Static article seed values MUST remain outside the runtime count tables.

#### Scenario: Existing totals

- **WHEN** the frozen KV contains site PV and existing article PV values
- **THEN** the corresponding D1 counters match those runtime values before the first new request is accepted

#### Scenario: Recent visitor history

- **WHEN** a visitor counted in KV on the migration UTC day returns on that same day after cutover
- **THEN** the prior visitor contributes once to cumulative UV across the change and the new view increments PV

#### Scenario: Repeat import

- **WHEN** the same cutover import is retried before enabling the new writer
- **THEN** site PV, article PV, cumulative UV, and active visitor hashes still match the reconciled baseline

## MODIFIED Requirements

### Requirement: Per-article PV endpoint

`GET https://views.chenxiaosheng.com/v/<slug>` SHALL return JSON `{"pv": <int>}` for a published article using its D1 counter, without static seed. Responses SHALL be eligible for a short cache lifetime and MUST perform zero database mutations. A published article without a runtime counter SHALL return PV zero. A storage error MUST NOT be presented as a successful counter value.

#### Scenario: Legacy article reader

- **WHEN** two legacy GET requests read a published article with stored PV 42 and there are no count submissions between them
- **THEN** both responses contain `{"pv": 42}` and the stored value remains 42

#### Scenario: Stored value absent

- **WHEN** a published article has no runtime PV row
- **THEN** a read returns `{"pv": 0}` without creating a row

### Requirement: Site-wide PV and UV endpoint

`GET https://views.chenxiaosheng.com/v/site` SHALL return JSON `{"pv": <int>, "uv": <int>}` from D1 without incrementing either number. Responses SHALL be eligible for a short cache lifetime. UV SHALL be the cumulative count of distinct UTC date and visitor hash pairs. Worker MUST compute the visitor hash using the incoming Cloudflare IP, the UTC date, and the server secret. The current day's contribution SHALL already be included in the cumulative UV. A storage error MUST NOT be presented as a successful counter value.

#### Scenario: Site count read

- **WHEN** a legacy client requests `/v/site`
- **THEN** it receives site PV and cumulative UV without writing to D1 or KV

#### Scenario: Repeat and new visitor

- **WHEN** the same IP submits two accepted views on the same UTC day and a second IP submits one accepted view that day
- **THEN** site PV increases by three and cumulative UV increases by two

#### Scenario: UTC date boundary

- **WHEN** the same IP submits an accepted view on each side of UTC midnight
- **THEN** cumulative UV increases once for each date

### Requirement: Slug validation

The Worker SHALL accept only slugs that match `[A-Za-z0-9][A-Za-z0-9._-]{0,99}` and exist in the canonical Pelican publication manifest. Slug identity is case-sensitive. Invalid, unknown, or unverified slug submissions MUST NOT add a D1 or KV counter or increment site statistics. The empty body of a valid count submission represents a page without an article.

#### Scenario: Existing historical slug

- **WHEN** a published slug contains upper-case letters, dots, or underscores, such as `how-to-top-up-U.S-AppleID-for-Chinese`
- **THEN** the Worker accepts it with the original case and punctuation

#### Scenario: Unknown or malformed slug

- **WHEN** a request supplies an unpublished slug, a slash, leading dot, space, or overlong body
- **THEN** the Worker rejects it without incrementing site or article values

#### Scenario: New article publication

- **WHEN** Pelican publishes a new article and the Worker refreshes the published manifest
- **THEN** the new slug is eligible without a Worker code change

### Requirement: CORS restricted to production origin

Worker SHALL return `Access-Control-Allow-Origin: https://www.chenxiaosheng.com` only when the request origin matches exactly and SHALL accept counter writes only from a request with that exact `Origin`. Cross-origin requests, missing Origin, and non-POST methods MUST NOT increment either kind of count. Legacy GET data SHALL stay readable by the production site. The Worker MUST validate HTTP method before applying state changes.

#### Scenario: Production origin

- **WHEN** the production site submits the authorized method and required body type
- **THEN** the Worker may count the request after validating the remaining conditions and exposes the response to that origin

#### Scenario: Third-party origin or non-mutating method

- **WHEN** the request contains a foreign or missing Origin for a count submission, or uses GET, HEAD, or OPTIONS
- **THEN** no counter is changed

### Requirement: Free-tier cost containment

The deployed counter Worker SHALL have no active KV binding. Each accepted count SHALL use one bounded D1 transaction. The foreground COUNT path MUST NOT list or scan all previously seen visitors. Legacy reads may use edge cache and MUST NOT invoke the counting path. D1 row writes and rate-limit results SHALL be measurable during rollout.

#### Scenario: One article page load

- **WHEN** an eligible article page is loaded in production
- **THEN** one counter POST is sufficient for site PV, site UV and article PV, and zero Workers KV operations are incurred

#### Scenario: Legacy GET traffic

- **WHEN** crawlers or older clients request large numbers of legacy GET responses
- **THEN** those requests do not change cumulative statistics or consume Workers KV operations

## REMOVED Requirements

### Requirement: Daily UV archival via scheduled trigger

**Reason**: The accepted count transaction now accumulates the daily visitor contribution directly in D1.

**Migration**: Preserve historical archived and eligible unarchived UV during cutover. A bounded scheduled D1 cleanup removes old deduplication records without changing accumulated PV or UV.
