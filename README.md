# coze-docs-sync

A Claude Code / agent **skill** that mirrors the official Coze docs (**[docs.coze.cn](https://docs.coze.cn)**,
扣子) to local Markdown — preserving the site's exact left-nav directory tree, one `.md` per page.

No browser, no login, no scraping of rendered HTML. It calls the same internal **arcosite** API the
site itself uses, so you get the *original* Markdown source of every page, cleanly, in seconds.

## What it does

```
GetBusStructureById  ──▶  the full nav tree (titles, paths, dirs, page ids)
        │
        ▼
/api/open/docs/{business_id}/{_id}  ──▶  raw Markdown for each page
        │                                 (the "打开 markdown" button)
        ▼
local mirror: 03-Agent/02-使用 Agent/09-技能/01-技能概述.md  +  > 来源：<url>
```

- **Exact directory mirror** — folders by section title, pages as `NN-标题.md`; the `NN` prefix keeps
  the site's ordering.
- **Original Markdown** — the page source, not HTML converted back to text.
- **Idempotent** — a `.coze-sync-manifest.json` tracks output; each run reconciles local with live and
  removes pages that disappeared upstream.
- **Zero dependencies** — one Node file, global `fetch` + `node:crypto`. Nothing to `npm install`.

## Example

Syncing `cozespace` produces 46 docs across 8 nested directories:

```
01-了解扣子.md
02-快速开始/
  01-开始使用扣子.md
  02-打造你的 AI 团队.md
03-Agent/
  01-定制 Agent/
    01-概述.md ...
  02-使用 Agent/
    09-技能/
      01-技能概述.md ...
04-AI 编程/
06-探索/
...
```

## Quick start (no install)

```bash
git clone https://github.com/LcpMarvel/coze-docs-sync.git
node coze-docs-sync/scripts/sync.mjs --out ./coze-docs
```

Sync a different space:

```bash
node coze-docs-sync/scripts/sync.mjs --space guides --out ./coze-编程文档
```

Known spaces: `cozespace` (扣子使用文档), `guides` (扣子编程), `tutorial`, `developer_guides`,
`dev_how_to_guides`, `cozeloop`, `customers`, `coze_pro`. For any other space, pass
`--business-id <id>` directly.

## Install as a skill

Use the [`skills`](https://github.com/vercel-labs/skills) CLI — it detects your agent (Claude Code,
Cursor, Codex, …) and links the skill into the right place:

```bash
# global (user-level), available in every project:
npx skills add -g LcpMarvel/coze-docs-sync

# …or project-level, into the current repo only:
npx skills add LcpMarvel/coze-docs-sync
```

<details>
<summary>Manual install (clone + symlink)</summary>

```bash
git clone https://github.com/LcpMarvel/coze-docs-sync.git

# Claude Code (user-level skills):
ln -s "$(pwd)/coze-docs-sync" ~/.claude/skills/coze-docs-sync
```

</details>

Once installed, the skill triggers whenever you ask to sync / update / pull the Coze docs.

## What's in the box

| Path | What |
| --- | --- |
| [`SKILL.md`](SKILL.md) | Skill definition: when to use, flags, output layout, API internals |
| [`scripts/sync.mjs`](scripts/sync.mjs) | The sync script — tree fetch, signing, mirror, manifest reconcile |

## How it works

The Coze docs site is a React SPA backed by ByteDance's **arcosite** doc platform. Two endpoints are
all that's needed:

1. **Nav tree** — `POST /api/open/playground/doc` with `x-arcosite-action: GetBusStructureById`,
   `x-arcosite-content` (md5 of the JSON body) and an `authorization` HMAC-SHA1 signature. The client
   AK/SK are the literal `"*"` — a server-side proxy substitutes the real keys, so the call needs no
   auth. Returns the nested tree.
2. **Page body** — `GET /api/open/docs/{business_id}/{_id}` returns the page's raw Markdown.

`app_id` and the per-space `business_id` values are hard-coded at the top of `scripts/sync.mjs`,
lifted from the site's `index.*.js` bundle. If a redesign breaks them, re-inspect that bundle around
`setOpenAPIConfig`, `cryptoSignature`, and `/api/open/docs/`.

## Requirements

- **Node 18+** (global `fetch`, `node:crypto`). No other dependencies.

## Disclaimer

Unofficial. It uses the same public, unauthenticated endpoints the docs site serves to anonymous
visitors, purely to make a local/offline copy for reading. All documentation content remains the
property of Coze / 字节跳动. Respect their terms; don't hammer the API (default concurrency is a polite 5).

## License

[MIT](LICENSE) © LcpMarvel
