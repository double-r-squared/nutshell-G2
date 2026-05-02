# Repository Guide for AI Coding Agents

This is the canonical onboarding file for anyone — human or agent — contributing
to the **Nutshell** phone app. Read this top-to-bottom before touching code.
CLAUDE.md delegates to this file plus a few Claude-specific notes.

---

## What this is

Nutshell is the **phone-side companion app** for a universal reader that streams
to Even Realities G2 glasses. The phone webview ingests documents (PDFs, URLs,
images, markdown, voice), turns them into structured `Item`s via an LLM, and
pushes them to the glasses over the Even Hub BLE bridge.

This repo is only the phone app. The server, browser extension, and VS Code
extension live in **sibling repos** that publish independently. See
[Sibling repos](#sibling-repos) below.

---

## Quick start

```bash
npm install
npm run dev          # Vite dev server with hot reload at localhost:5173
npm run build        # production build → dist/
npx tsc --noEmit     # type-check (there's no test suite yet)
```

The app runs as a webview inside the Even Hub companion app. Version lives in
[`app.json`](app.json) — **bump it before every significant deploy** (see
Conventions below).

### What needs to be configured to actually run

1. **OpenRouter API key** — paste into Settings → OpenRouter API key. Stored
   under `localStorage['universal-reader:openrouter-key']`.
2. **Optional: Nutshell server** — to stream a project's docs folder to the
   glasses or receive URLs from the browser extension. Settings → Nutshell
   Servers → paste `address:port` + API key from the server's terminal banner.
3. **Optional: head gestures** — off by default. Settings → Head gestures →
   enable + run the one-time direction calibration.

---

## Repo layout

```
.
├── app.json               # Even Hub manifest — version, permissions, whitelist
├── index.html             # Vite entrypoint (trivial, loads src/main.tsx)
├── package.json           # dev/build scripts (no test target yet)
├── tsconfig.json          # strict TS config (jsx: react-jsx)
├── vite.config.ts         # @vitejs/plugin-react + @tailwindcss/vite
│
├── src/
│   ├── main.tsx           # ENTRY. Imperative startup → React mount.
│   │                      #   Awaits Even Hub bridge, hydrates persistence,
│   │                      #   creates GlassesApp + HeadGesturesController,
│   │                      #   then renders <App/>.
│   ├── App.tsx            # AppShell + transparent inline header (theme toggle
│   │                      #   left, gear/home right) + view switching + sync
│   │                      #   prompt host + imperative-React `runReconcile` shim
│   ├── theme.css          # Tailwind v4 entry. Imports tokens-light + typography
│   │                      #   + utilities; @source the toolkit's compiled JS so
│   │                      #   utility names resolve; @theme inline maps the
│   │                      #   toolkit's CSS vars to Tailwind theme keys; dark
│   │                      #   override under [data-theme="dark"] +
│   │                      #   prefers-color-scheme media query.
│   ├── style.css          # Residual styles for the imperative QR overlay only
│   │
│   ├── views/
│   │   ├── NotesView.tsx           # Upload + URL ingest cards, IngestStatus slot,
│   │   │                           #   notes feed (drag-to-reorder via @dnd-kit;
│   │   │                           #   the whole Card is the drag surface,
│   │   │                           #   export + trash icons on the right of the
│   │   │                           #   title row stop propagation on pointerdown
│   │   │                           #   so taps stay taps). Order persists locally
│   │   │                           #   and propagates to the glasses home list
│   │   │                           #   via state.items.
│   │   ├── ChatView.tsx            # Top-level chat tab (sibling of NotesView,
│   │   │                           #   reached via the [chat][notes] segmented
│   │   │                           #   toggle in the App header). Internal nav:
│   │   │                           #   sessions list ↔ chat detail. Detail is the
│   │   │                           #   typing surface ONLY (textarea w/ 0/999
│   │   │                           #   char counter + back + WS status row); the
│   │   │                           #   actual chat display lives on the glasses
│   │   │                           #   as three screens (chat-list / chat-prompt
│   │   │                           #   / chat-expanded), driven via
│   │   │                           #   glassesApp.enterChatList / enterChatPrompt
│   │   │                           #   / setChatTopics / updateChatInput /
│   │   │                           #   setChatSendHandler. Phone pre-truncates
│   │   │                           #   topic strings (getTopicChars), glasses
│   │   │                           #   render verbatim. Single tap on the input
│   │   │                           #   region commits the textarea draft.
│   │   └── SettingsView.tsx        # OpenRouter, Server (collapsible w/ IP+key+
│   │                               #   LLM rows, info popover, eye+copy), LLM
│   │                               #   routing SegmentedControl (Off/Prefer/
│   │                               #   Strict), Glasses layout (collapsible:
│   │                               #   topic-width / topic-chars / preview-chars
│   │                               #   / chat-input-height sliders + indent
│   │                               #   toggle, debounced auto-repush), Head
│   │                               #   gestures (info popover), Developer
│   │                               #   (default-collapsed, Glasses status row +
│   │                               #   sync + scrollable log)
│   │
│   ├── modals/
│   │   └── SyncDiscardFlow.tsx     # Two-step Dialog: Sync/Discard + type-to-confirm
│   │
│   ├── components/
│   │   ├── ThemeToggle.tsx         # Sun/moon button; cycles system→light→dark.
│   │   │                           #   Persisted to localStorage[nutshell:theme-pref].
│   │   │                           #   Defaults to Light on first run.
│   │   ├── YellowButton.tsx        # Primary-action button (Go, Save, Calibrate,
│   │   │                           #   Connect-when-valid). Uses toolkit
│   │   │                           #   --color-accent-warning bg with forced
│   │   │                           #   dark text (theme-independent contrast).
│   │   │                           #   tone='auto' → gray; tone='yellow' → yellow.
│   │   ├── InfoPopover.tsx         # `i` icon button → Dialog. Used in card
│   │   │                           #   action slot to keep cards clean while
│   │   │                           #   surfacing context on demand.
│   │   └── IngestStatus.tsx        # Reserved-space (44 px) status slot under
│   │                               #   the URL/file ingest cards. States: idle
│   │                               #   (empty placeholder), loading (toolkit
│   │                               #   Loading + typewriter cycling hero verb),
│   │                               #   success (auto-fade), warning (Jina
│   │                               #   fallback), error (dismissable).
│   │
│   ├── state/
│   │   ├── store.ts                # useSyncExternalStore facade over AppState.
│   │   │                           #   The patched onChange ALSO bumps the
│   │   │                           #   version counter — useSyncExternalStore
│   │   │                           #   skips re-renders when getSnapshot
│   │   │                           #   returns the same reference, and we
│   │   │                           #   mutate state in place.
│   │   ├── ingest-status.ts        # Process-wide IngestStatus singleton with
│   │   │                           #   subscribe/notify. NotesView reads via
│   │   │                           #   useIngestStatus(); main.tsx writes to
│   │   │                           #   it during WS-driven URL relays so the
│   │   │                           #   loading hero shows up there too.
│   │   ├── server-updating.ts      # Persisted "server is updating" flag with
│   │   │                           #   in-memory success/idle states.
│   │   │                           #   doc-session.ts marks disconnected on
│   │   │                           #   WS-close-after-auth and reconnected on
│   │   │                           #   the next welcome (with /health
│   │   │                           #   refetch). 5-min stale timeout.
│   │   │                           #   ServerUpdatingOverlay +
│   │   │                           #   ServerUpdatingBanner read it.
│   │   ├── sessions.ts             # Phone-only chat sessions singleton.
│   │   │                           #   Persisted at nutshell:sessions:items;
│   │   │                           #   sortByActive + lastActiveAt-stamp
│   │   │                           #   reorder durability (mirror of items
│   │   │                           #   pattern in store.ts).
│   │   ├── error-routing.ts        # classifyIngestError(err) — picks the
│   │   │                           #   right Recent-errors log target
│   │   │                           #   (server vs OR), pushes the entry,
│   │   │                           #   returns IngestStatus error fields.
│   │   ├── error-navigation.ts     # Cross-component coordinator for the
│   │   │                           #   LoadingPopup's "see settings" tap →
│   │   │                           #   App flips view, target card consumes
│   │   │                           #   request and pulses the row.
│   │   ├── server-errors.ts        # Server-side Recent-errors singleton
│   │   │                           #   (parallel to openrouter-errors).
│   │   └── AppContext.tsx          # bridge / glassesApp / headGestures / store
│   │
│   ├── types.ts           # Item / Section / QA / FileEntry / ServerEntry
│   ├── store.ts           # localStorage-backed note CRUD + QA helpers.
│   │                      #   addItem / removeItem / markActive / reorderItems
│   │                      #   (user-driven drag-to-reorder, local-only).
│   ├── persistence.ts     # hydrate/flush between bridge storage and localStorage
│   ├── format.ts          # shared text-normalization helpers
│   ├── debug-console.ts   # intercepts console.* → collapsible Settings panel
│   ├── qr-scanner.ts      # imperative camera overlay (not yet React-migrated)
│   │
│   ├── UI/                # Glasses-side rendering (runs in webview, drives bridge)
│   │   ├── controller.ts          # GlassesApp state machine (all screens)
│   │   ├── recent-view.ts         # home screen: notes + server rows
│   │   ├── long-form-view.ts      # overview (split: nav | preview)
│   │   ├── full-text-view.ts      # reading (fullscreen text + ask/qa background)
│   │   ├── ask-view.ts            # Ask overlay (half-screen, top)
│   │   ├── qa-view.ts             # QA Bank list overlay + QA Detail screen
│   │   ├── doc-home-view.ts       # doc-home (folder/file browser)
│   │   ├── head-gestures.ts       # IMU accelerometer → look-up/look-down
│   │   ├── mode-menu-view.ts      # root mode-menu (Local Notes / Doc Servers).
│   │   │                          #   Double-tap soft-hides the UI (see uiHidden
│   │   │                          #   on AppState).
│   │   ├── remote-list-view.ts    # remote project list (reachable from
│   │   │                          #   mode-menu → Doc Servers)
│   │   ├── constants.ts           # screen constants (MAX widths, timeouts,
│   │   │                          #   container IDs incl. CHAT_NAV_ID,
│   │   │                          #   CHAT_PREVIEW_ID, CHAT_STREAM_ID,
│   │   │                          #   CHAT_INPUT_ID, MENU_TIME_ID,
│   │   │                          #   MENU_LIST_ID, CHAT_SESSIONS_ID,
│   │   │                          #   CHAT_SESSIONS_TITLE_ID)
│   │   └── text-utils.ts          # shared text-clipping helpers
│   │
│   ├── client/            # External services (OpenRouter, Nutshell server, etc.)
│   │   ├── client.ts              # generateItem (LLM) + API key storage
│   │   ├── ask.ts                 # voice Ask: audio → transcript + answer
│   │   ├── errors.ts              # typed errors + friendlyMessage()
│   │   ├── export.ts              # markdown export (single note / all)
│   │   ├── crypto.ts              # PSK AES-256-GCM envelope (mirrors server)
│   │   ├── doc-registry.ts        # server list persistence
│   │   ├── doc-session.ts         # per-server HTTP/WS lifecycle + events
│   │   ├── doc-list.ts            # flat vs grouped folder ordering
│   │   ├── glasses-layout.ts      # persisted layout knobs (indent mode, topic
│   │   │                          #   split, topic chars, preview chars,
│   │   │                          #   chat input height). Read on every render
│   │   │                          #   by long-form-view, doc-home labeler, and
│   │   │                          #   the chat screen pushes. Written from the
│   │   │                          #   Glasses-layout settings card.
│   │   ├── chat-ws.ts             # useChatKeys(sessionId) — WS lifecycle hook
│   │   │                          #   for /chat/keys. Opens on chat-detail
│   │   │                          #   mount, runs encrypted hello, ships
│   │   │                          #   keystrokes (16 ms debounced), drives
│   │   │                          #   Ollama/OpenRouter prompts (sendPrompt)
│   │   │                          #   AND Claude Code prompts (sendCCPrompt
│   │   │                          #   + sendPermissionResponse +
│   │   │                          #   sendChoiceResponse). Linear-backoff
│   │   │                          #   reconnect.
│   │   ├── claude-code.ts         # encrypted-fetch wrappers for /claude-code
│   │   │                          #   /status and /sessions. Used by the
│   │   │                          #   '+ New CC' picker in ChatView.
│   │   ├── llm-chat.ts            # streamPrompt dispatcher (Ollama vs
│   │   │                          #   OpenRouter) + isClaudeCodeSession()
│   │   │                          #   helper. CC sessions bypass streamPrompt
│   │   │                          #   and call sendCCPrompt directly because
│   │   │                          #   tool-events don't fit the token-only
│   │   │                          #   callback shape.
│   │   ├── transcribe.ts          # useNutshellSTT() React hook — owns the WS
│   │   │                          #   lifecycle for /transcribe/stream and
│   │   │                          #   pipes audio from the toolkit's
│   │   │                          #   GlassBridgeSource (G2 mic) through to
│   │   │                          #   the server. Skips toolkit's STTEngine
│   │   │                          #   because createProvider() is a closed
│   │   │                          #   switch. getTranscribeStatus() probes
│   │   │                          #   /health.features.transcribe.
│   │   ├── transcribe-settings.ts # Persisted Voice-to-text preferences:
│   │   │                          #   provider (auto/server/cloud), cloud
│   │   │                          #   fallback toggle, Whisper model, VAD
│   │   │                          #   silence threshold, auto-send-on-pause.
│   │   ├── model-colors.ts        # provider → brand-color map. Drives the
│   │   │                          #   left-edge stripe + chat-history
│   │   │                          #   selected-turn flag color (Anthropic
│   │   │                          #   orange, OpenAI green, Meta blue, etc.)
│   │   ├── server-llm.ts          # "route LLM through server" toggle + helper
│   │   └── prompts/               # LLM harnesses (text files)
│   │
│   └── data-stream/       # Ingest pipelines: raw input → Item
│       ├── from-file.ts           # file picker → classify → route
│       ├── from-link.ts           # URL → Jina Reader → LLM → Item
│       ├── from-markdown.ts       # raw .md passthrough (no LLM)
│       ├── markdown.ts            # parseMarkdownSections
│       └── mode.ts                # summary vs upload decision
│
├── docs/                  # See docs/README.md for the index
│   ├── README.md          # start here
│   ├── nutshell-server/   # phone-side integration (THIS repo's docs)
│   ├── nested-titles.md   # heading-hierarchy rendering
│   ├── getting-started/ · guides/ · reference/ · community/   # Even SDK ref
│
├── assets/                # screenshots + icons
├── CLAUDE.md              # Claude-specific notes (delegates here)
├── AGENTS.md              # this file
└── README.md              # user-facing overview
```

Legacy files are flagged `# LEGACY` in the tree above. Leave them in place —
we may re-route navigation through them later; removing them requires thinking
through state transitions in `controller.ts`.

---

## Core architecture

### Webview UI stack

The phone webview uses React 19 + Vite + Tailwind v4 with `even-toolkit`
as the component library. UI is composed of toolkit primitives
(`AppShell`, `Card`, `ListItem`, `Toggle`, `Input`, `Button`, `Dialog`,
`StatusDot`, `StatGrid`, `SegmentedControl`, `FileUpload`, `Loading`,
etc.) styled by the toolkit's design tokens. Tailwind needs both an
`@source` directive pointed at the toolkit's compiled JS (so utility
names get generated) AND an `@theme inline` block mapping the toolkit's
CSS vars to Tailwind theme keys; both live in `src/theme.css`.

Navigation is stack-style — no bottom tab bar. The shell is a single
transparent header strip with the theme toggle pinned top-left and a
gear (Notes → Settings) or home (Settings → Notes) icon top-right. Dark
mode is selected by tapping the sun/moon toggle (cycles
`system → light → dark`); when set to System it follows
`prefers-color-scheme`. First-run default is Light.

Glasses-side rendering (`src/UI/`), persistence (`src/persistence.ts`,
`src/store.ts`), ingest pipelines (`src/data-stream/`), and remote
services (`src/client/`) are all framework-agnostic and run unchanged.
React only owns the phone webview's UI.

### Boot flow (`src/main.tsx`)

1. `waitForEvenAppBridge()` — blocks until the Even Hub injects its bridge.
2. `hydratePersistence(bridge)` — mirrors bridge-storage items into `localStorage`
   so read paths are synchronous.
3. `setStoreMutationHooks({onItemUpserted})` wires the existing store
   mutations into background `persistNote()` calls.
4. `loadItems()` — returns the home-list items.
5. `createAppStore(state)` — wraps `AppState`'s imperative `onChange`
   with a React-friendly subscribe API (`useSyncExternalStore`).
6. `new GlassesApp(bridge, state)` — takes over the glasses screen
   lifecycle. Same instance is exposed to React via context.
7. `loadDocServers()` + `connectServer()` — reconnect saved server.
   The connect callback bumps the React store and triggers a one-shot
   reconcile, which routes the Sync/Discard prompt back to App.tsx.
8. `setUrlEventHandler` — browser-extension URL relays.
9. `new HeadGesturesController(bridge, ...)` — IMU stream, gated by
   the reading screen via `state.onChange`.
10. `createRoot(...).render(<App/>)` — hands the rest off to React.

The React tree only manages **phone webview UI**. All data flow
(items, server session, head gestures, glasses screen state) lives in
the imperative singletons created in steps 6–9; React subscribes to
them via the store for re-renders.

### Glasses UI state machine (`src/UI/controller.ts`)

`GlassesApp` owns **all** glasses screen transitions. No other module pushes
containers directly. Screens:

| Screen | Source file | Purpose |
|---|---|---|
| `home` | recent-view.ts | notes list + `📡 <Name> (N)` server rows. Double-tap soft-hides UI (sets `uiHidden`). |
| `overview` | long-form-view.ts | split view: section headings (nav) \| section preview |
| `reading` | full-text-view.ts | fullscreen text of the selected item |
| `ask` | ask-view.ts | half-screen top overlay (listening/thinking/answer) |
| `qa-bank` | qa-view.ts | half-screen bottom list of saved Q&As |
| `qa-detail` | qa-view.ts | full-screen single Q&A |
| `doc-home` | doc-home-view.ts | file/folder browser for a Nutshell server project |
| `mode-menu` | mode-menu-view.ts | root menu (`📝 Local Notes` / `📡 Doc Servers`). Double-tap soft-hides UI. |
| `remote-list` | remote-list-view.ts | server list reachable from mode-menu |
| `chat-list` | controller.ts (inline) | Long-form-shape: pre-truncated topic list (left, marker on selected row) + preview of the selected prompt's full content (right). Same `getTopicSplit` / `getTopicChars` knobs as the overview screen. Single tap → `chat-prompt`; double tap → home. Scroll changes selected prompt — fires `chatTopicChangeHandler` so the phone's `setSelectedIdx` recomputes streamText and pushes it back via `setChatTopics`. |
| `chat-prompt` | controller.ts (inline) | Split: stream container (top, selected prompt + reply) + bordered input region (bottom, live keystroke echo). Input region is the **only** event-capturing container on this screen — single tap fires the phone-side `chatSendHandler` (commits the textarea draft); double tap → `chat-expanded`. Bottom region height = `chat-input-height` setting. |
| `chat-expanded` | controller.ts (inline) | Full-screen paged stream (same shape as `reading`). Pages via `paginateBytes(STARTUP_TEXT_BYTES)`. Single tap → `chat-prompt` (input region restored, phone-side draft preserved); double tap → `chat-list`; scroll pages within topic, **and crosses into the next/prev topic at boundaries** — `chatExpandedJumpToLast` flag carries the "land on last page" intent across the async hop when scrolling backward across a boundary. |
| `chat-sessions` | controller.ts (inline) | Glasses-side session picker. Reached when `chat` is selected on the root menu and clicked. Lists the phone-side sessions singleton (`getSessions()`). Scroll moves highlight; click loads that session into chat state via `enterSessionFromGlasses` and pushes `chat-list` (or `chat-prompt` for an empty session); double tap → root menu. |

**Root menu (`uiHidden = true`).** The launch surface when no specific
recent is being opened. AppState's `uiHidden` flag routes
`renderCurrent()` to `pushMenu()`, which renders:

- A time text container in the top 40 px (24-hour clock, no events).
- A single `ListContainer` below it with two items (`'  chat'`,
  `'  notes'`). Standard list-screen pattern (mirrors `home`,
  `mode-menu`, `qa-bank`): the SDK manages scroll-to-select +
  tap-to-click and bolds the highlighted row via
  `isItemSelectBorderEn: 1`. **No marker prefix on the labels** —
  decorating the rendered label without updating
  `listLabelsForScreen()` breaks `normalizeListIndex`'s label-match
  path silently.

Routing: scroll updates `menuTarget` (the cursor for sysEvent fallback,
since sys events don't carry idx); click trusts the SDK's idx from
the listEvent; double-click calls `bridge.shutDownPageContainer(1)`
(SDK exit-confirm popup). Click navigates: chat → `chat-sessions`
picker; notes → home (recents).

A 30-second `menuTick` re-pushes while hidden so the clock stays
current. The screen field underneath is preserved — phone-driven
entry points (`enterChatList`, `enterChatPrompt`, browser-extension
push) clear `uiHidden` so the user lands on the requested screen
instead of the menu.

**Container-ID convention.** Every container has a unique ID across
*all* screens. IDs in the chat-surface range (CHAT_NAV_ID = 14 …
CHAT_INPUT_ID = 17), root-menu (MENU_TIME_ID = 13, MENU_LIST_ID =
18), and chat-sessions (CHAT_SESSIONS_ID = 21, CHAT_SESSIONS_TITLE_ID
= 22) overlap nothing else. Earlier collisions (e.g. BLANK_ID + 1/+2
hitting CHAT_NAV_ID silently broke `pushMenu`) wasted iterations.
New screens should pick the next free ID, not arithmetic on an
existing one.

**Diagnostic logging tags** (verbose, present while the menu / chat-
sessions surfaces stabilize):

- `[menu:listEvent-raw]` / `[menu:sysEvent-raw]` — what the SDK fires.
- `[menu:event]` — what `handleMenuList` receives after normalization.
- `[menu:pushMenu]` — render start, result, skip-already-rendering.
- `[chat-sessions:push]` / `[chat-sessions:event]` /
  `[chat-sessions:enter]` — the same coverage for sessions screen.
- `[nav:list-suppress-echo]` / `[nav:sys-suppress-echo]` — when the
  300 ms `lastNavAt` guard drops a stale event.

When chasing a navigation bug, the raw + normalized log pair tells
you whether the bug is in the SDK report (`*-raw` shows wrong idx /
name) or in our normalization (`*-raw` is fine but `event` log is
wrong).

**In-flight indicator (cross-cutting).** A small text container at top-right
appears over any of the screens above whenever an LLM or ingest call is in
flight. Provider-aware animation at 400 ms tick:

- Local LLM: `.` → `..` → `...`
- OpenRouter: `*` → `**` → `***`

Lives in [`src/UI/busy-indicator.ts`](src/UI/busy-indicator.ts). Driven via
`GlassesApp.setBusy(provider)` / `clearBusy()` from the call sites in
[`src/main.tsx`](src/main.tsx). Container is `isEventCapture: 0` and gets
prepended to every screen's container list inside `renderPage` — the
screen's own event-capture container remains last, so routing is unchanged.
The ticker uses `textContainerUpgrade` in place so it doesn't rebuild the
page on every frame.

Navigation map (doubles as a sanity check when adding screens):

```text
home ──double-tap──► exit (shutDownPageContainer)
  │
  ├─ click note ─► overview ─► reading ─► ask | qa-bank
  │                                        (double-tap → reading)
  │
  └─ click 📡 project row ─► doc-home (root)
                               │
                         ┌─────┴─────┐
                    click folder  click file
                         │            │
                   doc-home         overview ─► reading ...
                   (sub-folder)     (double-tap → doc-home)
```

### Even SDK quirks (read these before touching screen code)

- **Event-capture container must be LAST.** The SDK routes events to the last
  container that has `isEventCapture: 1`. Overlays (Ask, QA Bank) render the
  reading text as a background container first with `isEventCapture: 0`, then
  the overlay on top with `isEventCapture: 1`. Swap the order → events route
  to the wrong screen.
- **Overview input needs a text container, not a list container.** The left
  nav is a list but the *right* preview is a text container with
  `isEventCapture: 1` — the list container does not reliably receive scroll
  events. This is why selection state lives in JS, not the SDK.
- **`ListItemContainerProperty` has no `currentSelectItemIndex`.** Track selection
  in `AppState`; sync via firmware scroll events (`SCROLL_TOP_EVENT` /
  `SCROLL_BOTTOM_EVENT`).
- **Taps arrive two ways.** Some come through as `eventType`, some as
  `sysEvent` with `eventSource` and no `eventType`. Normalize both in input
  handlers.
- **IMU requires `createStartUpPageContainer` to have run first.** Calling
  `bridge.imuControl(true)` before the first container renders silently fails.

### Storage layers

| Data | Layer | Lifetime |
|---|---|---|
| Notes (`items`) | `localStorage` mirror + **Nutshell server JSON files** when connected | Survives restarts; survives Even Hub repackages via the server |
| QA bank per-note | inside Item.qas (mirrored to server) | Survives with the note |
| Pending / error QAs | ephemeral (`purgeEphemeralQAs` on load) | Current session only |
| OpenRouter key | `localStorage['universal-reader:openrouter-key']` | Survives |
| Nutshell server (single entry) | `localStorage['nutshell:doc-servers']` | Survives |
| Server-LLM toggles | `localStorage['nutshell:use-server-llm']` + `nutshell:hard-prefer-local` + `nutshell:local-retry-count` | Survives |
| Head-gesture calibration | `localStorage['head-gesture:pitch-axis'] / pitch-sign-down` | Survives |
| Nutshell session state (file lists, fetched doc items) | in-memory `DocSession` | Cleared on reload |
| Session doc items | **never persisted** | Session only |

Rule of thumb: **server doc files are session-scoped; user notes are
persisted both locally and on the server when one is connected**. The server
copy is the authoritative one — see [`docs/notes-sync.md`](docs/notes-sync.md).

### Server-backed notes

User notes (file ingests, URL summaries, voice asks) persist on the connected
Nutshell server. localStorage is a session cache; the server is the source of
truth so notes survive Even Hub repackaging.

- `src/client/notes-sync.ts` — `reconcileWithServer`, `persistNote`,
  `deleteNoteRemote`, `fetchNoteRemote`. Force-push-all reconciliation on
  every boot/reconnect.
- `src/store.ts` exports `setStoreMutationHooks` — `main.tsx` wires it to
  call `persistNote(item)` after every upsert (`addItem`,
  `appendPendingQA`, `patchQA`).
- Per-note delete is phone-first: `removeItem(id)` locally, then a
  fire-and-forget `deleteNoteRemote(id)` to the server. Deletions only
  ever originate from the phone — the local UI is the source of truth.
  If the server delete fails (unreachable, etc.) the next reconcile
  re-pushes the phone's set; any orphan that persists on the server is
  surfaced through the Sync/Discard prompt.
- WS `note-added` / `note-updated` / `note-removed` broadcasts arrive
  on the WebSocket but are not consumed by the phone. The dispatch
  branches were removed from `doc-session.ts`. note-removed is
  intentionally ignored — honoring it would let a remote client delete
  the user's local notes, violating the phone-as-source-of-truth model.
- Sync/Discard prompt fires automatically when reconcile detects server-only
  notes. Discard requires typing `yes delete` to confirm.

Full design + algorithm: [`docs/notes-sync.md`](docs/notes-sync.md).

### Nutshell server integration (`src/client/`)

The phone talks to one or more `nutshell-server` instances over an encrypted
envelope:

- `crypto.ts` — `aesKey = SHA-256(apiKey)`, 12-byte IV + AES-256-GCM, wire format
  `{iv, data}` base64. The key **never crosses the wire** — auth is implicit in
  successful decryption. Matches `nutshell-server/lib/crypto.js` byte-for-byte.
- `doc-registry.ts` — persists `[{id, name, url, key}]` under
  `localStorage['nutshell:doc-servers']`.
- `doc-session.ts` — per-server `DocSession` holding:
  - `Map<projectId, ProjectState>` (file list + fetched items per project)
  - WS lifecycle with exponential-backoff reconnect (1s → 30s cap)
  - Event dispatch: `project-registered`, `project-unregistered`, `file-*`, `url`
  - Emits structured `[connect]`, `[health]`, `[auth]`, `[projects]`, `[ws]`
    logs via `console.info` — these surface in the Settings debug console.
- `server-llm.ts` — `tryServerChatCompletion()` helper. When the "Use connected
  server's LLM" toggle is on AND a connected server reports `features.llm`,
  `client.ts:generateItem` routes the OpenAI-compatible call through the
  server's Ollama. Falls back to OpenRouter on any failure.

Full docs: [`docs/nutshell-server/architecture.md`](docs/nutshell-server/architecture.md).

### Head gestures (`src/UI/head-gestures.ts`)

Accelerometer-only (no gyro on G2). Two classes:

- `HeadGestureDetector` — pure, unit-testable. Push samples via `push(sample)`;
  emits `onLookUp` / `onLookDown` via callback. Axis-agnostic — a one-time
  `DirectionCalibrator` flow records which accelerometer axis corresponds to
  pitch (persisted as `head-gesture:pitch-axis` / `pitch-sign-down`).
- `HeadGesturesController` — bridge + lifecycle. Owns
  `bridge.imuControl(true/false)`, timestamps samples with `performance.now()`,
  forwards to the detector. Exposes `setActive(bool)` — **IMU stream physically
  stops whenever we're off the reading screen** to keep BLE airtime clear
  for image pushes and audio capture. Defensive callback check in `main.tsx`
  drops samples that slip through a screen transition.

Wired: `onLookUp → app.enterAsk()`, `onLookDown → app.enterQaBank()`.

### Errors (`src/client/errors.ts`)

Typed errors: `EmptyAudioError`, `MissingApiKeyError`, `OpenRouterHttpError`,
`LlmSchemaError`. Throw at the ingest/client layer; let `friendlyMessage(err)`
render a short user-facing label. **Raw stacks go to `console.error` only** —
the debug console picks them up automatically.

---

## Conventions

### Commits

- One logical change per commit; commit message in imperative mood.
- For bug-fix commits on features with known roadmaps, mention which phase
  the fix relates to.
- Co-authored-by trailer for agent contributions is welcome but not required.

### Code style

- TypeScript strict mode; no `any` — use `unknown` at boundaries and narrow.
- Tabs in existing source files (follow the file you're editing).
- **No emojis in log output, comments, or docs prose.** UI-visible labels
  that contain emojis (e.g. `📡 Name (N)` on the glasses) are exceptions —
  those are rendered icons, not decoration.
- Log format: `[scope] lowercase message with values` — e.g.
  `[health] ok — "Nutshell Server" · features: url-relay, multi-project`.
- Comments: default to **no comments**. Only add them for non-obvious *why*
  (hidden constraint, surprising invariant, workaround for a specific bug).
  Never narrate *what* the code does; naming should.

### Versioning

- `app.json`'s `version` bumps every significant deploy. Patch for bug fixes,
  minor for new features, major for breaking layout/data changes.
- Sibling repos track their own versions — don't bump them from here.

### When to update docs

- Adding a screen → update [CLAUDE.md](CLAUDE.md) (Glasses UI section) + this
  file's screen table.
- Adding a localStorage key → update the Storage layers table above.
- Adding a Nutshell wire change → update
  [`docs/nutshell-server/architecture.md`](docs/nutshell-server/architecture.md)
  *and* coordinate with the server repo (`../nutshell-server/docs/api.md`).
- Adding a new sensitive file pattern → update `.gitignore`.

---

## What NOT to do

- **Don't put server or extension code in this repo.** They live in sibling
  repos (`../nutshell-server/`, `../nutshell-browser/`, `../nutshell-vscode/`)
  and publish independently.
- **Don't import from `../loggingagent.md`.** That's the agent's
  private scratch space at the workspace root (gitignored). Project
  knowledge lives in docs, not in the logging-agent file.
- **Don't commit `.nutshell-api-key`, `.nutshell-server.pid`, `.env`,
  `*.ehpk`, `roadmap.md`.** All covered by `.gitignore`.
- **Don't use `--no-verify` on commits** unless explicitly asked.
- **Don't assume a test suite.** There isn't one yet. Type-check with
  `npx tsc --noEmit` and manually verify UI changes in the dev server.
- **Don't rename legacy `mode-menu-view.ts` / `remote-list-view.ts` away**
  until the navigation paths that may re-use them are settled.
- **Don't add retries or fallbacks for cases that can't happen.** LLM output
  validation is the one exception — schema validation failures surface as
  `LlmSchemaError`.

---

## Sibling repos

Three packages ship outside this repo. Updates to wire formats or shared
conventions require coordinated changes; update both sides of the boundary.

| Repo | Role | Where |
|---|---|---|
| `nutshell-server` | local HTTP/WS server + optional Ollama proxy | `../nutshell-server/` → [double-r-squared/nutshell-server](https://github.com/double-r-squared/nutshell-server) |
| `nutshell-browser` | MV3 browser extension — one-click URL send | `../nutshell-browser/` → [double-r-squared/nutshell-browser](https://github.com/double-r-squared/nutshell-browser) |
| `nutshell-vscode` | VS Code extension — registers workspace docs as a project | `../nutshell-vscode/` → [double-r-squared/nutshell-vscode](https://github.com/double-r-squared/nutshell-vscode) |

Each has its own `README.md` and `docs/`. The wire protocol is documented in
`../nutshell-server/docs/api.md`.

---

## Debugging

- **Debug console.** Settings tab → Developer → *Connection log*. Collapsed
  by default; auto-opens on any error. Captures all `console.*` calls and
  structured `[scope] message` lifecycle events from `doc-session.ts`.
  First place to look for "why doesn't the server connect" issues.
- **Bridge / screen / item status.** Settings → Glasses status. Shows the
  live `AppState` so you can see what screen the glasses think they're on.
- **Dev server.** `npm run dev`. The webview runs in a desktop browser — you
  get real devtools, hot reload, and no BLE — so most UI iteration doesn't
  need the glasses. When you do need the glasses, build + deploy to the
  Even Hub companion.

---

## Related reading

- [docs/README.md](docs/README.md) — doc index
- [docs/nutshell-server/architecture.md](docs/nutshell-server/architecture.md) — full server-integration design
- [docs/nutshell-server/folder-navigation.md](docs/nutshell-server/folder-navigation.md) — `groupFolders` ordering algorithm
- [docs/nested-titles.md](docs/nested-titles.md) — heading-hierarchy flattening
- Even SDK reference: [docs/getting-started/](docs/getting-started/), [docs/guides/](docs/guides/)
- Sibling-repo docs (linked above)
