# Nutshell Server — Phone-side integration

This doc covers how the **Nutshell phone app** (this repo) connects to one or
more `nutshell-server` instances, each of which hosts one or more **projects**
registered at runtime by VS Code extensions.

The server itself lives in a sibling repo (`../nutshell-server/`) and has its
own architecture doc. See `folder-navigation.md` for the folder-grouping UI
behaviour inside a project.

## Changes in 0.11.1

- **Folder layout is now automatic.** The "Group files by folder" toggle is
  gone; `buildDocList` picks per-project: all-files-in-folders → folders-
  only (no inline files), mix of folder + root files → indented, no
  folders → flat list. See `folder-navigation.md` for the heuristic and
  rationale.
- **Folder emoji renders correctly.** Bug: `sanitize()` was wrapping the
  whole row label including the leading `📁`, stripping it. Fix: sanitize
  the dynamic label only, concatenate the emoji separately. Same shape
  the `📡` home-list rows use.
- localStorage key `nutshell:doc-group-folders` is no longer read or
  written. Existing values are silently ignored on upgrade.

## Changes in 0.11.0

- **Server-backed notes.** Notes (file ingests, URL summaries, voice asks)
  now persist on the connected Nutshell server as JSON files. The webview's
  localStorage is a session cache; if the Even Hub repackages and wipes
  storage, notes are recovered from the server on next boot. Full design
  in [`docs/notes-sync.md`](../notes-sync.md).
- **Single-server lock-in.** UI collapses from a multi-server list to one
  entry slot. `doc-registry.ts` migrates the legacy array format on first
  read. Multi-server support was never used in practice; locking in single-
  server is the architectural foundation for clean note ownership.
- **New endpoints (server 0.4.0+):** `POST /notes`, `POST /note`,
  `POST /notes/upsert`, `POST /notes/delete`. New WS events `note-added`,
  `note-updated`, `note-removed`.
- **Sync/Discard prompt** fires automatically on every reconnect when the
  server has notes the phone doesn't. Discard requires typing `yes delete`
  (no extra state needed for the fresh-install case).
- **Mutation hooks** — `store.ts` exports `setStoreMutationHooks` which
  `main.ts` wires to `persistNote` for fire-and-forget background upserts.
  Delete is orchestrated explicitly (server delete first, then local) for
  fail-fast behavior on offline.

## Changes in 0.10.1

- Patch round following on-device testing of 0.10.0:
  - Stale "no capable server" meta-text — `refreshServerLlmMeta()` now also
    fires after a successful `connectServer`, so the LLM availability copy
    updates the moment the WS hello succeeds.
  - Prefer/Hard-prefer toggles now act as a 3-state group (off / soft /
    hard); enabling Hard auto-enables Prefer; disabling Prefer clears Hard.
  - Schema-fail recovery added — see "Schema-fail recovery" below. New
    `nutshell:local-retry-count` setting (0–5, default 2).
  - Busy-indicator container bumped from `48×20` to `56×40` so the SDK
    stops treating it as scrollable.

## Changes in 0.10.0

- Top-right glasses in-flight indicator (`.`/`..`/`...` for local,
  `*`/`**`/`***` for OpenRouter). See `src/UI/busy-indicator.ts`.
- Routing rewrite: `routeChatCompletion` replaces the old inline fallback in
  `generateItem`. Adds `POST /llm/ping` (server 0.3.0+) for fast failover,
  plus a new "hard-prefer local" toggle. Full table in the routing section
  below.
- Prompts updated to preserve code line breaks (long-form prompt + both
  reformat-note prompts on the server side).

## Changes in 0.9.0

- `nutshell-server` is now multi-tenant: a single server hosts many projects
- The phone's home screen shows **one `📡` row per project**, not per server.
  Multiple projects from the same server collapse into separate rows
- `doc-session.ts` grew a per-server `Map<projectId, ProjectState>` with its
  own file list and item cache
- `AppState` gained `docProjectId`; most doc-navigation code takes
  `(serverId, projectId)` instead of `serverId` alone
- Wire changes: `POST /files` requires `projectId`; `POST /file` requires
  `{projectId, id}`; WS events include `projectId` for file events

## System diagram

```text
     ┌────────────────────────┐       ┌────────────────────────┐
     │ VS Code extension      │       │ Browser extension      │
     │ (embeds server)        │       │ (sends URLs)           │
     └─────────────┬──────────┘       └───────────┬────────────┘
                   │  local                       │ local
                   ▼                              ▼
        ┌─────────────────────────────────────────────────┐
        │  nutshell-server (multi-tenant)                 │
        │                                                 │
        │  GET  /health                 (plaintext probe) │
        │  POST /ping                   (encrypted auth)  │
        │  POST /projects[/register|/unregister]          │
        │  POST /files           {projectId}              │
        │  POST /file            {projectId, id}          │
        │  POST /analyze                                  │
        │  POST /llm                                      │
        │  WS   /events                                   │
        └───────────────────────┬─────────────────────────┘
                                │  LAN / Tailscale
                                ▼
                 ┌─────────────────────────────┐
                 │ Phone companion app (this)  │
                 │ src/client/crypto.ts        │
                 │ src/client/doc-session.ts   │
                 │ src/client/doc-registry.ts  │
                 │ src/main.ts (settings card) │
                 └──────────────┬──────────────┘
                                │ BLE / Even SDK
                                ▼
                        ┌───────────────┐
                        │  G2 Glasses   │
                        └───────────────┘
```

Data flow is one-way per stream: server → phone → glasses. The glasses never
reach the server directly. All HTTP/WS calls happen inside the phone webview.

## Transport

All payloads except `/health` are AES-256-GCM encrypted with a key derived
from the server's API key:

```text
aesKey = SHA-256(apiKey)
```

The API key is never transmitted. Authentication is implicit: if decryption
produces a valid GCM auth tag, the sender knew the key. A packet sniffer on
the LAN sees only opaque ciphertext.

Wire format:

```json
{ "iv": "<base64 12-byte IV>", "data": "<base64 ciphertext+16-byte GCM tag>" }
```

Client implementation: [`src/client/crypto.ts`](../../src/client/crypto.ts).
Matches the server's `nutshell-server/lib/crypto.js`.

## Client modules

| Module | Responsibility |
| --- | --- |
| `src/client/crypto.ts` | PSK AES-GCM envelope; `encryptedFetch`, `encryptedFrame`, `decryptFrame` helpers |
| `src/client/doc-registry.ts` | Persistent server list under localStorage key `nutshell:doc-servers` |
| `src/client/doc-session.ts` | Per-server session state, HTTP + WS lifecycle, event dispatch, `getLlmCapableServer()` |
| `src/client/server-llm.ts` | Single global toggle + `tryServerChatCompletion()` helper used by `client.ts` to route through `/llm` |
| `src/main.ts` | Settings card, connect/disconnect UI, URL event handler registration, LLM toggle |

### Server registry

Persisted under `localStorage['nutshell:doc-servers']`:

```ts
interface ServerEntry {
  id: string       // uuid generated at add-time
  name: string     // from /health response
  url: string      // e.g. "http://100.123.147.70:4242"
  key: string      // API key
}
```

Exports: `loadDocServers()`, `addDocServer(entry)`, `getDocServer()`,
`clearDocServer()`, `setDocServer(entry)`.

### Session

In-memory only — never persisted. Cleared on page reload. Intentional:
file lists and content are cheap to re-fetch and expensive to keep stale.

```ts
interface DocSession {
  entry: ServerEntry
  status: 'connecting' | 'connected' | 'error'
  files: FileEntry[]
  items: Map<string, Item>
  ws: WebSocket | null
  features: { docs: boolean; url: boolean }
}
```

Key operations:

- `connectServer(entry, onUpdate)` — probes `/health` (plaintext), calls
  `/ping` (encrypted key check), fetches `/files` if the server reports
  `features.docs`, opens the WebSocket
- `fetchFileContent(serverId, fileId)` — `POST /file` with `{id}`, parses
  with `parseMarkdownSections`, caches in `items`
- `setUrlEventHandler(fn)` — registers a module-level callback for `url`
  events from any connected server
- WebSocket dispatch — file events update `session.files`; `url` events call
  the registered handler

### WebSocket handshake

After the WS upgrade, the client must send an encrypted `{ "type": "hello" }`
frame within 5 seconds. Server replies with an encrypted welcome and begins
delivering events:

```json
{ "type": "welcome",      "name": "My Project" }
{ "type": "file-added",   "id": "...", "name": "...", "folder": "..." }
{ "type": "file-updated", "id": "..." }
{ "type": "file-removed", "id": "..." }
{ "type": "url",          "url": "https://...", "title": "...", "receivedAt": 1714000000000 }
```

Reconnect on close with exponential backoff (1 s → 30 s cap).

## URL ingestion flow

When the browser extension sends a URL to the server, it broadcasts a `url`
event. The phone's `doc-session.ts` dispatches via `setUrlEventHandler`, which
`main.ts` wires to:

```text
server WS ──► url event ──► setUrlEventHandler callback
                                    │
                                    ▼
                      setIngestBusy(true, "Analyzing ...")
                                    │
                                    ▼
                           ingestLink(url)                  ← src/data-stream/from-link.ts
                                    │
                              Jina Reader                   ← https://r.jina.ai/<url>
                                    │
                              OpenRouter                    ← https://openrouter.ai
                                    │
                                    ▼
                              addItem(item)
                                    │
                                    ▼
                     glassesApp.refreshItems(items)         ← pushes to glasses home
```

## Routing LLM calls through the server (with fast-failover)

Two toggles on the phone control routing (both in Settings → Nutshell Server):

| Toggle | localStorage key | Default |
|---|---|---|
| Prefer connected server's LLM | `nutshell:use-server-llm` | off |
| Hard-prefer local | `nutshell:hard-prefer-local` | off |

Three effective modes:

```
USE  HARD  Behavior
───  ────  ─────────────────────────────────────────────────────────────
OFF  any   Always OpenRouter. No ping, no local-LLM network traffic.
ON   OFF   Soft-prefer. Sends POST /llm/ping (1.5 s timeout) first. On
           ping success → local LLM. On ping failure or local-LLM call
           failure → OpenRouter fallback (requires OpenRouter key).
ON   ON    Commit to local. No up-front ping. Calls POST /llm with a
           generous 60 s timeout. On local failure: OpenRouter fallback
           ONLY if an OpenRouter key is configured — otherwise throws
           LocalLlmUnreachableError so the user sees a clear error
           instead of a silent downgrade.
```

The browser extension passes `preferLocalLlm: true` (Phase 3) in its
`/analyze` call; the phone honors that for the URL's ingest by promoting
the request to hard-prefer mode (still respects the toggle-OFF override).

Provider selection fires a callback `onProviderSelected(provider)` from
`routeChatCompletion` back up to `main.ts`, which calls
`GlassesApp.setBusy(provider)` so the top-right glasses indicator glyph
matches reality (`.` / `..` / `...` for local, `*` / `**` / `***` for
OpenRouter).

Failure modes and the errors they throw:

| Condition | Error |
|---|---|
| Toggle OFF + no OpenRouter key | `NoLlmAvailableError` |
| Toggle ON + no capable server + no OpenRouter key | `NoLlmAvailableError` |
| Toggle ON + hard-prefer + local network failure + no OpenRouter key | `LocalLlmUnreachableError` |
| Local schema-fail + no OpenRouter key + retries exhausted | `LlmSchemaError(attempts=N+1)` |
| OpenRouter response fails schema validation | `LlmSchemaError` |
| OpenRouter HTTP error (401/429/5xx/etc.) | `OpenRouterHttpError` |

All flow through `friendlyMessage(err)` at surface sites.

### Schema-fail recovery

Small local models occasionally return malformed JSON or skip required
fields. `generateItem` handles this:

1. Local responded with bad output AND OpenRouter key is set → silent fall
   back to OpenRouter (one-shot, no retry — OR is reliable). Surfaces
   `"Local LLM returned malformed output, falling back to OpenRouter…"` via
   `onStatus` so the phone-side ingest text reflects the switch.
2. Local responded with bad output AND no OpenRouter key → retry the local
   LLM up to `nutshell:local-retry-count` more times (default 2, max 5,
   configurable in Settings → Nutshell Server). Each retry surfaces
   `"Local LLM returned malformed output, retrying (n/N)…"`. Final failure
   throws `LlmSchemaError(attempts=N+1)` whose `friendlyMessage` is
   `"Local LLM kept returning malformed output after N+1 attempts"`.
3. OpenRouter response fails validation → throw immediately. No retry.

Retry count `0` means "fail fast" — no retries, surface the error after the
first malformed response.

Files:

- `src/client/server-llm.ts` — toggle persistence, `pingLocalLlm`,
  `callLocalLlm`, `routeChatCompletion` (the main entry point)
- `src/client/client.ts` — `generateItem` delegates to `routeChatCompletion`;
  owns the OpenRouter call details
- `src/client/errors.ts` — `NoLlmAvailableError`, `LocalLlmUnreachableError`

## Future: server-side URL ingestion (Phase 3)

Even without Phase 2 opt-in, the phone still does the Jina fetch + LLM call
itself when a URL arrives via WS. Phase 3 moves that work entirely to the
server — the extension's `/analyze` will produce a finished `Item` and the
phone will receive it via WS ready-to-render. See
`nutshell-server/docs/ollama.md` for that roadmap.

## Glasses screens

The home screen shows notes plus a `📡 <Name>  (<N>)` row per connected
server. Clicking a server row pushes doc-home (file list for that server).
See `folder-navigation.md` for file-ordering behaviour inside doc-home.

Glasses navigation map:

```text
home ──double-tap──► exit (shutDownPageContainer)
  │
  ├─ click note ─► overview ─► reading ─► ask / qa-bank
  │
  └─ click 📡 server ─► doc-home (root)
                          │
                ┌─────────┴──────────┐
           click folder          click file
                │                    │
           doc-home (folder)     overview ─► reading ...
           (double-tap           (double-tap → doc-home)
            → root)
           root doc-home
           (double-tap → home)
```

`AppState` fields:

```ts
docServerId?: string
docFolderId?: string
docListItems: DocListEntry[]
docItem?: Item          // session-only doc item when viewing a file
```

## Data lifetime

| Data | Storage | Lifetime |
| --- | --- | --- |
| Server URLs + keys | localStorage | Survives restarts |
| `groupFolders` toggle | localStorage | Survives restarts |
| File list | in-memory session | Cleared on reload |
| Doc item content | in-memory session | Cleared on reload |
| Regular notes | Bridge localStorage | Survives restarts |
| Session doc items | never persisted | Session only |

## Security notes

- PSK key never crosses the wire
- `/health` is plaintext by design (probe only, no secrets)
- WebSocket hello handshake means a hijacker can't subscribe to the event
  stream without knowing the key
- Path traversal guard on `/file` — resolved path must stay within the
  server's `docsPath`
- Plain HTTP on the wire is OK against casual sniffers (body is encrypted)
  but not against a dedicated attacker. For hostile networks, tunnel via
  Tailscale — the server banner surfaces the Tailscale IP when detected

## Related docs

- `../../../nutshell-server/README.md` — server setup
- `../../../nutshell-server/docs/architecture.md` — server-side internals
- `../../../nutshell-server/docs/crypto.md` — PSK scheme + threat model
- `../../../nutshell-server/docs/api.md` — endpoint reference
- `../../../nutshell-server/docs/ollama.md` — local LLM integration
- `../../../nutshell-browser/README.md` — browser extension
- `../../../nutshell-vscode/README.md` — VS Code extension + transform feature
