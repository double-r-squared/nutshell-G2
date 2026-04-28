# Nutshell

A universal reader for your Even G2 glasses.

Imagine you're walking to a meeting. You have a 40-page PDF you were supposed to read, an article someone DM'd you, a photo of a whiteboard you haven't transcribed, and a link to documentation you haven't read.

What if all of that was already in your field of view, distilled down to what matters?

## What it does

Nutshell accepts any document — PDFs, articles, links, photos, even your own voice — and turns them into a simple, readable stream on your Even Realities glasses.

- **Universal input.** Drop in a file, URL, or image. Nutshell handles the rest.
- **Simple glasses UI.** Home, overview, reading — plus Ask and QA Bank overlays. Scroll, click, done.
- **Hands-free gestures.** Look up to Ask a voice question, look down to open the QA Bank for the current note.
- **AI-enhanced.** Summaries and Q&A so you only read what matters. Every Q&A is saved per-note.
- **Save your notes.** One-click markdown export, straight to disk.
- **Live project docs + browser URL relay.** Connect to a local Nutshell server to stream a docs folder to the glasses and to receive URLs from the browser extension with one click. Optionally runs against a local LLM via Ollama so you don't need an OpenRouter key. See [`docs/nutshell-server/architecture.md`](docs/nutshell-server/architecture.md).

## Phone view

The companion web view — drop in a file or URL, browse your notes, export to markdown. The Settings tab also holds the OpenRouter API key, head-gesture toggles, and a one-time direction calibration.

![Nutshell phone view and glasses display](assets/screenshot.png)

## On the glasses

Three main screens plus two overlays. Scroll to navigate, tap to open, double-tap to go back.

**Overview** — split view. Section headings on the left, live preview on the right.

![Overview screen, first section](assets/glasses_20260418182620.png)

Scroll the temple to jump between sections; the preview updates as you go.

![Overview screen, second section](assets/glasses_20260418182627.png)

**Reading** — tap a section to drop into fullscreen text. Pages span the entire note.

![Reading screen](assets/glasses_20260418182631.png)

**Ask overlay** — while reading, single-tap or look up to bring up a half-screen bordered overlay at the top of the display that listens for a voice question. Hold for at least a second, then single-tap to send; double-tap dismisses. Reading stays visible in the bottom half behind it. Every question is persisted to the current note's QA Bank — even if you dismiss before the answer lands.

If the model can't be reached or your utterance was too short, the QA Bank shows a short `ERROR: …` entry so you can see what happened. Those entries are *ephemeral* — they clear the next time you open the app. Any Ask that was still in flight when the app was closed is also dropped on restart rather than left as a stuck "Thinking…".

**QA Bank overlay** — while reading, look down to open a half-screen list of every Q&A saved against the current note, rendered at the bottom of the display. Scroll to highlight, tap an entry to view the full question and answer, double-tap to dismiss.

## Head gestures

Head gestures are off by default. Enable them in the Settings tab:

1. Toggle on **Look up → Ask** and/or **Look down → QA Bank**.
2. Run the one-time **Calibrate** flow — it walks you through three held poses (straight ahead, down at your lap, up at the ceiling) so the detector learns which accelerometer axis maps to pitch on your head. Stored locally; you can recalibrate any time.

Gestures only fire while you're in the reading view, and the IMU stream is physically stopped whenever you're elsewhere — this keeps the BLE link clear for image pushes, audio capture, and input events.

## Companion packages

Three sibling packages ship alongside this repo (each one separately publishable):

| Package | What it does | Install |
| --- | --- | --- |
| [`nutshell-server`](../nutshell-server) | Local server: serves a docs folder + accepts URL events + optional Ollama LLM proxy | `npm install -g nutshell-server` |
| [`nutshell-browser`](../nutshell-browser) | MV3 browser extension: one click to send the current tab to the glasses | Load unpacked from `chrome://extensions` (publish to Web Store later) |
| [`nutshell-vscode`](../nutshell-vscode) | VS Code extension: embeds the server + one-button "Transform docs for G2" via Claude Code | Load via `F5` in the extension folder (publish to Marketplace later) |

The phone app talks to any running `nutshell-server` via Settings → **Nutshell Servers**. Each server hosts any number of **projects**, each of which shows up on the glasses home screen as a separate `📡 <Name> (N)` row. Projects are usually registered by VS Code windows via the `nutshell-vscode` extension. All transport is AES-256-GCM encrypted with a pre-shared key; the key itself is never transmitted.

When a connected server was started with `--ollama`, a second checkbox — **Use connected server's LLM when available** — routes the phone's `generateItem` calls through that server's local Ollama instead of OpenRouter. The request/response shape is identical to the OpenAI chat completions API, so it's a drop-in swap with automatic fallback to OpenRouter if the local call fails. See [`docs/nutshell-server/architecture.md`](docs/nutshell-server/architecture.md) for the phone-side design.

## Building and running the phone app

```bash
npm install
npm run dev      # local dev server, hot reload
npm run build    # production build into dist/
```

The app is deployed to the Even Hub companion app as a webview. Version lives in [`app.json`](app.json) — bump it before every significant deploy.

## Debugging server connections

The Settings tab has a collapsible **Connection log** section under Developer.
It's a live feed of structured `[scope] message` events covering the full
Nutshell-server session lifecycle — `[connect]`, `[health]`, `[auth]`,
`[projects]`, `[ws]` — plus any errors. Errors auto-open the panel. Use it
when a server entry is stuck on "connecting…" or when a project isn't
showing up on the glasses.

The log also captures all `console.*` output and uncaught promise rejections,
so application bugs surface there too without needing the devtools overlay.

## For contributors

Agent or human, start with [`AGENTS.md`](AGENTS.md) — it covers repo layout,
architecture, conventions, gotchas, and what *not* to do. Full docs index
at [`docs/README.md`](docs/README.md).
