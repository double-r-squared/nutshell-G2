# CLAUDE.md

This is the Claude Code entry point for the repo. The canonical project guide
— repo layout, architecture, conventions, gotchas — lives in
[`AGENTS.md`](AGENTS.md). **Read it before making changes.**

This file only adds Claude-specific notes that don't belong in the
vendor-neutral agent guide.

---

## Before editing code

1. Read [`AGENTS.md`](AGENTS.md) (section headings are signposts — skim first,
   deep-read the sections relevant to your change).
2. For Nutshell/server-facing work, also read
   [`docs/nutshell-server/architecture.md`](docs/nutshell-server/architecture.md).
3. For glasses screen changes, open the screen's source file under `src/UI/`
   and skim its imports — screen state lives in `src/UI/controller.ts`,
   rendering is split per screen.

## Tooling quirks in this repo

- **No test suite.** Verify type-safety with `npx tsc --noEmit`. For UI
  changes run `npm run dev` and exercise the flow in a browser — the Vite
  dev server renders the phone webview without needing the glasses.
- **Deploying to glasses.** Build with `npm run build`, then package via the
  Even Hub app. The `*.ehpk` file at repo root is an ephemeral packaging
  artifact — `.gitignore`d, regenerated on every deploy.
- **app.json version bump.** Required before every significant deploy
  (see `feedback_version_bump` in [`../loggingagent.md`](../loggingagent.md)).
  Patch for bug fixes, minor for features, major for breaking.

## Memory

The assistant's structured scratch lives in
[`../loggingagent.md`](../loggingagent.md) at the workspace root — it
follows the workspace, not any one repo. The previous per-repo
`memory/` folder was consolidated there on 2026-04-26. Two standing
reminders worth surfacing here:

- User prefers terse output with no trailing recap of what you just did
  — the diff speaks for itself.
- Never mention the logging-agent file unless asked, and never dump its
  content into regular project docs (AGENTS.md, CLAUDE.md, docs/).

## Out-of-repo boundaries

Three sibling packages live alongside this repo at
`../nutshell-server/`, `../nutshell-browser/`, `../nutshell-vscode/`. Each has
its own `AGENTS.md` / `CLAUDE.md`. **Do not** copy server or extension code
into `even/`. Wire-format changes need coordinated edits in both repos —
follow the procedure in AGENTS.md → "When to update docs".

## Writing style in this codebase

- Logs are `[scope] lowercase message` — no emojis, no exclamation points.
- Comments default to *none*. When necessary, explain *why*, not *what*.
- Documentation prose is professional and emoji-free, with the narrow
  exception of icons that describe actual rendered UI strings
  (e.g. describing the `📡 <Name>` row on the glasses).

When in doubt, match the tone of the file you're editing.
