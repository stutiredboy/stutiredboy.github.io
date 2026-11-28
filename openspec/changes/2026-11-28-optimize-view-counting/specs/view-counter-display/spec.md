## MODIFIED Requirements

### Requirement: Article meta row shows view count

The article meta row SHALL display `👁 N 次阅读` in its existing position, with `N` equal to the article's static seed plus the valid `articlePv` from the same count response used for site stats. The element MUST start hidden. A failed or malformed response MUST leave an unseen element hidden and preserve a count already rendered from valid data.

#### Scenario: Data loaded

- **WHEN** the current article has a seed of 300 and the count response contains `articlePv: 7`
- **THEN** the article meta row displays `👁 307 次阅读`

#### Scenario: Article has no seed

- **WHEN** an article slug is absent from static seed data and the valid count response contains `articlePv: 2`
- **THEN** the article meta row displays `👁 2 次阅读`

#### Scenario: Count unavailable

- **WHEN** the request fails or has no valid `articlePv` for the displayed article
- **THEN** no new article count is displayed and any existing valid count remains visible

### Requirement: Site-wide stats in footer

The footer SHALL keep the existing site PV and UV display. All eligible canonical production pages SHALL make at most one `POST /v/count` when initialized. Article pages SHALL send their own slug. The remaining page types SHALL send an empty body. The footer SHALL populate both values only from a successful response with valid totals. Failed responses MUST leave an unseen footer hidden and preserve an already rendered valid count.

#### Scenario: Article page

- **WHEN** a reader opens a published article on the canonical site
- **THEN** a single POST supplies both the article meta and footer stats, with no additional legacy endpoint requests

#### Scenario: Non-article page

- **WHEN** a reader opens the home page, archive, tag, author page, or other production static page
- **THEN** a single POST with an empty body requests the footer totals

#### Scenario: Count endpoint unavailable

- **WHEN** the Worker cannot return a valid count response
- **THEN** the page remains usable and no newly zeroed numbers or error placeholders appear

### Requirement: Seed overlay logic

The frontend MUST load static article estimates from the Pelican-published `/theme/data/view-seeds.json` and add the current slug's seed to the valid runtime `articlePv` exactly once. Missing file or slug MUST behave as a zero seed. Seed values MUST NOT be written to the runtime counter database.

#### Scenario: Seed present

- **WHEN** the seed for the page slug is 2,450 and the Worker returns `articlePv: 3`
- **THEN** the article count is displayed as `2,453`

#### Scenario: Seed cannot be loaded

- **WHEN** the seed file is unavailable and the Worker returns a valid runtime article count
- **THEN** the frontend displays the runtime count independently of the failed seed request

### Requirement: Local development no-op

The frontend SHALL send count requests only when the page runs at `https://www.chenxiaosheng.com`. Local preview and public mirror previews SHALL leave the article and footer counter elements hidden without submitting a production write.

#### Scenario: Local preview or mirror

- **WHEN** the author runs `pelican --listen` or opens the site under a non-canonical origin
- **THEN** the page renders without submitting to `POST /v/count`
