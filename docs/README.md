# Documentation

Two tracks live here:

## 1. Even SDK reference

Third-party SDK docs for working with Even Realities glasses. These don't
change unless Even ships a new SDK release — treat them as reference material.

- [`getting-started/`](getting-started/) — overview, architecture, installation, first app
- [`guides/`](guides/) — display, input events, device APIs, page lifecycle, design guidelines
- [`reference/`](reference/) — CLI, simulator, packaging
- [`community/`](community/) — external resources

## 2. Nutshell internals

Documentation specific to this app. Read these before touching the matching
subsystem.

- [`nutshell-server/architecture.md`](nutshell-server/architecture.md) — phone-side
  integration with the sibling `nutshell-server` package: transport (PSK
  AES-256-GCM envelope), session lifecycle, WS handshake, URL-ingest flow,
  LLM routing toggle, and all glasses screens added for doc reading
- [`nutshell-server/folder-navigation.md`](nutshell-server/folder-navigation.md) —
  the `groupFolders` toggle: how nested folders are ordered on the glasses
  doc-home screen
- [`nested-titles.md`](nested-titles.md) — how markdown heading hierarchy is
  rendered in the overview nav (flat list with leading-space indent)
- [`notes-sync.md`](notes-sync.md) — server-backed notes: reconcile algorithm,
  Sync/Discard prompt, mutation hooks, why notes survive Even Hub repackages

## Sibling repos

Nutshell has three companion packages that live outside this repo. Their
own docs are the source of truth for those components:

- `../../nutshell-server/` — local HTTP/WS server + optional Ollama proxy
- `../../nutshell-browser/` — MV3 browser extension
- `../../nutshell-vscode/` — VS Code extension (registers project docs)

Do **not** copy server or extension code into this repo — see [`CLAUDE.md`](../CLAUDE.md)
for the boundary rules.
