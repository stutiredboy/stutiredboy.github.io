# Repository & Writing Guide

This file provides guidance to AI agents (Claude Code, Codex, etc.) when working in this repository. **`AGENTS.md` and `CLAUDE.md` must be kept identical** — whenever you edit one, update the other in sync.

## Repository Overview

- **Purpose**: Source for the Pelican-generated blog **"小生说大声讲"** (https://www.chenxiaosheng.com), authored in Chinese by 陈小生. This repo holds *only* the source; built HTML is published to the `gh-pages` branch by CI.
- **Branch model**:
  - `source` — working branch; all authoring and config edits land here.
  - `gh-pages` — generated output, force-pushed orphan-style by `.github/workflows/deploy.yml`. Never edit by hand.
  - The default branch reported by Git (`main`) may point to `gh-pages` because it is the publish branch — PRs and commits should still target `source`.

## Build & Preview

Use the Python virtualenv at `~/.venv`:

```bash
source ~/.venv/bin/activate
pip install -r requirements.txt                              # Pelican 4.9, pelican-related, pelican-sitemap, Markdown 3
export PYTHONPATH=$PWD:$PYTHONPATH                           # so pelicanconf can import jinja_filters
pelican content -o output -s pelicanconf.py -t themes/stuhouse
pelican --listen                                             # local server on :8000 (optional)
```

There is no test suite, linter, or Makefile. CI (`.github/workflows/deploy.yml`) runs the same `pelican` build command on every push to `source` and deploys `output/` to `gh-pages` via `peaceiris/actions-gh-pages@v4`.

## Pelican & OpenSpec Notes

- **Plugins**: `pelicanconf.py` prepends the repo root to `sys.path` so top-level `jinja_filters.py` (exposes a `shuffle` Jinja filter) can be imported. Loaded plugins come from pip (`pelican_related`, `sitemap`) and vendored modules under `plugins/` (`PLUGIN_PATHS = ["plugins"]`, e.g. `tag_cloud.py`).
- **Theme**: Vendored under `themes/stuhouse/` — edit templates there directly, not via a submodule (`pelican-bootstrap3` was retired in `2026-04-19-modernize-blog-theme`).
- **Analytics & comments**: Disqus, Google Analytics, and AdSense were removed during theme modernization. Runtime page views use a self-hosted Cloudflare Worker + KV (`worker/`, see `view-counter-*` specs), and article comments use Giscus (`GISCUS_*` in `pelicanconf.py`, see `article-comments` spec).
- **OpenSpec workflow**: The project uses the spec-driven workflow (`openspec-*` / `opsx:*` skills):
  - `openspec/specs/` holds current capability specs (`article-comments`, `view-counter-backend`, `view-counter-display`, `view-seed-generation`).
  - `openspec/changes/archive/` keeps completed changes as dated records (`2026-04-19-modernize-blog-theme`, `2026-04-20-add-article-view-counts`, `2026-04-23-add-article-comments`).
  - Active changes live under `openspec/changes/<YYYY-MM-DD>-<kebab-name>/` with `proposal.md`, `design.md`, `tasks.md`, and `specs/<capability>/spec.md`.

## Authoring a Post

- Drop a Markdown file directly into `content/` (flat, not subfoldered). `content/pages/` is for standalone pages (currently `about.md`).
- Required metadata block (used by the theme and URL routing):
  ```
  Title: …
  Date: YYYY-MM-DD HH:MM:SS
  Tags: comma, separated
  Slug: kebab-case-slug
  Author: 小生说大声讲        # optional — falls back to AUTHOR in pelicanconf
  Summary: …                   # optional but recommended; surfaces on index pages
  ```
- **URL stability**: URLs are pinned to `posts/{YYYY}-{MM}-{DD}/{slug}.html` (`ARTICLE_URL` in `pelicanconf.py`). Never change the date or slug of a published post, or inbound links and Giscus comment threads will break.
- **Assets**: Put images and other assets under `content/static/` (served from `/static/…`), preferably in per-post folders (e.g. `content/static/<slug>/`).
- **Site root files**: `content/extra/` holds files copied to the site root (`CNAME`, `favicon.ico`, `robots.txt`, `ads.txt`), mapped via `EXTRA_PATH_METADATA`.

## 写作表达风格约束

以下约束依据本博客 2025 年以前（2013–2022，排除转载与招聘启事）的原创文章提炼而成，并叠加最高优先级时代口径要求。起草、改写或润色博客文章时须严格遵守。

### 最高优先级约束

- **禁止使用 2022 年以后的表达（最高优先级）**：所有用词、表达风格与表达习惯须严格遵循 2022 年以前（大模型普及前）的常规表达；不限制文中如实记载 2022 年以后的客观日期、实测数据、正式标准/文献引用，以及有权威出处的专业技术术语（首次出现须规范界定，仅作客观名词指称、不作营销修辞）。
- **明确规避的大模型 / 新媒体套话**：
  - 禁用高频 AI 腔与营销修辞：如频繁使用「不是 X，而是 Y」式反差句，以及「本质上来说」「值得注意的是」「总而言之」「让我们深入探讨」「一文讲透 / 一篇看懂 / 深度解析 / 全面拆解」「赋能 / 抓手 / 范式转移 / 降维打击 / 底层逻辑 / 认知升级 / 破局 / 闭环 / 心智 / 护城河」等。
  - 禁用过度模板化的排版：禁止全篇机械堆砌「**加粗短语**：解释」清单、Emoji 标题图标、三段式强行排比，以及结尾强行拔高升华或抒情金句。

### 视角与语气

- **一线工程实践者口吻**：以「我们」「笔者」「我」平等交流，文章以记录工作和学习中的实践、排查、踩坑与备忘为主，不居高临下，不布道，不喊口号。
- **克制、务实、坦然自嘲**：对不熟悉的领域、误判或走过的弯路如实交代，可适度自嘲（如「门外汉」「事后打脸了」「还是想得太简单了」），不事后诸葛亮。
- **轻度幽默与括号补注**：允许穿插克制的口语化轻吐槽，以及用括号做简短旁白、补充前提或收束范围（如「这里不再赘述」「这里不展开讨论」「供参考」）；正文不用现代 Emoji，必要时仅用极少量传统文本符号（如 `~`、`:-)`）。

### 叙事结构

- **开门见山、问题驱动**：首段直接交代故障现象、实际需求、背景或核心概念，不写宏大行业铺垫或抒情引言。
- **按真实排查与推理链路推进**：遵循「现象 / 背景 → 初步判断与试错 → 查文档 / 看日志 / 读源码验证 → 定位根因 → 方案与验证 → 小结 / 参考文档」的脉络，讲究「先确认是不是，再查为什么」，如实保留试错过程。
- **收尾干脆利落**：长文以「小结」「结论」「一些结论」「其它」+「参考文档」收束，用编号列出具体可落地的建议与坑点；短文直接「至此问题解决」结束，不强行升华主题。

### 证据与表达精度

- **一手资料优先**：涉及机制与根因时，优先引用官方文档、man 手册、源码片段、原始日志、完整配置、实测命令输出或对比图，避免空泛转述。
- **标明前提与适用边界**：尽量给出具体软件版本、操作系统、测试环境与条件；判断留有余地，多用「通常情况下」「大多数情况下」「理论上」「私以为」「建议根据业务情况调整」，避免绝对化断言。
- **以具体示例落地**：解释抽象概念或配置时，顺手给出一组具体例子（如具体库表名、IP、CPU 绑定组、参数表格），范围之外的内容点到即止。

### 句式、用词与排版

- **自然平实的技术书面语**：句式顺着思路自然展开，用「首先」「接下来」「那么」「可以看到」「需要注意的是」「至此」等平实过渡；可用简短设问自然承接下文（如「为什么呢？」「接下来怎么办呢？」）。
- **术语与空格规范**：常见英文技术原词直接保留（如 `binlog`、`checkpoint`、`fallback`、`quorum`），不做生硬意译；中英文及数字之间保留空格。
- **克制使用强调与标题**：
  - 重点语义或轻微反讽可用直角引号「」或常规双引号；
  - 粗体 `**...**` 仅用于真正关键的提醒、差异点或结论，不整段加粗；
  - 标题直白朴素（如「准备工作」「问题回放」「源码分析」「推荐分配方案」「小结」「参考文档」），不写夸张标题党；文章主标题以直接陈述主题为主，可偶带轻微俏皮。
- **列表与引用**：步骤、原因、结论优先用有序列表 `1. 2. 3.`，保持段落叙述连贯，避免把正常叙述全拆成碎片化短句列表；文中自然嵌入原始资料链接，文末汇总参考文档。
