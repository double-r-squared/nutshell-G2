# Changelog

All notable changes to the Nutshell phone app are documented here.

## 1.43.13 — SDK update from the phone

- Settings → Claude Code card grows a `vX.Y.Z` badge next to the
  title showing the installed `@anthropic-ai/claude-agent-sdk`
  version, styled identically to the server-version badge on the
  server card.
- Expanded card adds an **Update SDK** button (visible only when
  the SDK is already installed). Confirm dialog → `POST
  /admin/sdk-update` → busy state → green/red result line
  ("Updated from v0.2.126 → v0.2.140 · server restarting").
  Re-probes status ~4s later so the badge picks up the new
  version once the server's restart finishes.
- New `SdkUpdateResult` type + `updateClaudeSdk()` client wrapper.
- `ClaudeCodeStatus` gains `sdkVersion: string | null`.

## 1.43.12 — Chat-prompt reliability

- Coalesce dropped chat-prompt rebuilds. `pushChatPrompt` was
  silently early-returning when another render was already in
  flight, which stranded the screen at stale state for two
  symptoms: the input region not resizing when the first STT
  interim transcript arrived, and the visual not refreshing
  when the user double-tap-cleared the draft. Now sets a
  `chatPromptRebuildPending` flag and fires one trailing rebuild
  from the `finally` block via `queueMicrotask`. Same coalescing
  pattern even-toolkit's own `useGlasses` uses internally.
- Voice double-tap clears without auto-restart. Stays on
  chat-prompt; single-tap to start a fresh recording. Covers
  both locked-in and still-listening states.

## 1.43.11 — Hide sections without backing

- Sessions section gated behind `hasOpenRouterKey() ||
  getLlmCapableServer() !== null`. Without a working LLM route
  every "new chat" / chat detail action would dead-end on a
  routing failure; cleaner to remove the surface.
- Projects section gated behind `getActiveServer() !== null`.
  Projects only exist server-side; without a server there's
  nothing to register against.

## 1.43.10 — Topic chars slider actually scales

- Chat-list topic strings were getting truncated twice: once at
  session-load with `getTopicChars()` (cached per-session in a
  useMemo), and again at render via `windowedNavText`. The first
  truncation pinned the upper bound — once a prompt was chopped
  to e.g. 8 chars, dragging the slider to 24 had no effect.
  Dropped the pre-truncation; full-length sanitized prompts
  flow through and the per-row cap is applied fresh on every
  render.

## 1.43.1 — Stable release

First 1.x release. Production usage has been driving the app long enough
that pre-1.0 versioning no longer reflects reality.

## 0.43.x — Usage page

### 0.43.1

- Usage bars switched from dollar-budget percentages to message-count
  percentages. Anthropic publishes plan rate-limits in messages-per-window,
  not dollars (no API or docs page exposes a dollar cap). New defaults
  match Anthropic's published 5 h burst caps × clean weekly multipliers:
  Pro 45 / 300, Max 5× 225 / 1500, Max 20× 900 / 6000. OpenRouter bar
  stays in dollars (it's actually billed that way).

### 0.43.0

- New top-level Usage page. Three progress bars: Claude % of 5-hour
  rolling window, Claude % of 7-day rolling window, OpenRouter % of
  credits used. 30 s auto-refresh + manual refresh button.
- Plan-tier picker (Pro / Max 5× / Max 20× / Custom) with persisted
  custom-budget overrides for users on plans that don't match the canned
  tiers.
- Nav rework — `[theme] [usage / home] [settings / home]`. Each sub-view
  button swaps to a Home icon while active so there's a one-tap return.

## 0.42.x — Polish

### 0.42.3

- Trimmed all five InfoPopover bodies roughly in half — drop redundant
  explanations, keep what's actionable. The 55vh scroll cap from the
  earlier dialog fix catches anything that grows back.

### 0.42.2

- Console (Settings → Developer): Copy button next to Clear. Serializes
  the entries the user sees ("HH:MM:SS level message" per line) onto the
  clipboard, with a fallback `execCommand` path for webviews missing the
  async clipboard API.

### 0.42.1

- STT empty-input shrinks the chat-prompt input region to its 56 px
  minimum so the stream container has more vertical room during idle /
  listening. Expands back to the user's chosen height when a transcript
  lands.
- Glasses voice double-tap with empty draft now stops STT before paging
  to chat-expanded — the phone's orange border + pulsing mic clear
  instead of remaining stuck listening.

### 0.42.0

- Voice-to-text Settings card: Apply button. Picking a new Whisper model
  no longer requires a manual server bounce — Apply hits the server's
  new `/transcribe/restart` endpoint. The picker rows + button freeze
  while the request is in flight; success / error lands inline.
- **Claude Code multi-session empty-reply fix.** The Anthropic Agent SDK
  keys session JSONLs by encoded cwd; resuming required both UUID AND the
  same cwd that produced the file. Phone was passing only the UUID, so
  sessions whose JSONL lived in a non-server cwd silently failed
  (one session "worked," others sent prompts but received no reply).
  Persisted `Session.claudeCodeCwd`; auto-heals existing sessions on
  mount by fetching the server's session list.

## 0.41.x — STT bridge + UX polish

### 0.41.x highlights

- `window.__evenBridge` adapter shipped in `main.tsx` so even-toolkit's
  `GlassBridgeSource` finds the bridge without us calling its
  `useGlasses` hook. Fixes "audio source start failed: Glasses bridge
  not available" on every recording attempt.
- STT auto-stops on chat-detail unmount so the listening visuals don't
  survive a back-out.
- Chat-prompt hint replaces the cursor with steady "Tap to record" /
  "Listening…" / "Connecting…" text in STT mode.
- Cursor suppression flag — phone disables the blink while STT is
  listening / connecting so the absence of blink is itself the recording
  signal; cursor returns at the end of a locked-in transcript.
- Glasses chat-list preview reformat: drop the "[i/N] {topic}" header,
  strip leading "> ", collapse 3+ newlines to 2. chat-expanded preview
  unchanged.

See <https://github.com/double-r-squared/nutshell-G2> for the source.
