export type ItemType = 'long' | 'short'

export interface FileEntry {
  id: string
  name: string
  title: string
  folder: string
  path: string
  modifiedAt: number
  size: number
}

export interface ServerEntry {
  id: string
  name: string
  url: string
  key: string
}

export interface Section {
  heading: string
  content: string
}

type QAStatus = 'pending' | 'ready'

export interface QA {
  id: string
  title: string
  question: string
  answer: string
  status: QAStatus
  createdAt: number
  // Purged on next loadItems() — use for error states and anything we don't
  // want to survive an app restart.
  transient?: boolean
}

export interface Item {
  id: string
  title: string
  type: ItemType
  sections: Section[]
  createdAt: number
  lastActiveAt?: number
  qas?: QA[]
}

// Chat tab — phone-only persistence for v1 (sessions don't sync to the
// Nutshell server; promote to server-backed once the keystroke loop
// produces durable content).
//
// A Session is a list of Q-A pairs (Turns). Each turn is one user
// prompt + one assistant reply. v1's keystroke loop only produces
// the user side — the reply field stays empty until the LLM hop lands.

// Compact record of a Claude Code tool-use / tool-result pair.
// Present on Turn only for CC sessions; live-stream events flow
// through pending.toolEvents during the turn and snapshot here on
// commit. Same shape comes back from the on-disk import (server's
// /claude-code/turns endpoint), so resumed sessions show their full
// tool history without re-running.
export type CCToolEvent =
	| { kind: 'tool-use'; toolUseId: string; toolName: string; input: unknown }
	| { kind: 'tool-result'; toolUseId: string; result: unknown }

export interface Turn {
	id: string
	prompt: string
	reply: string
	createdAt: number
	// Tool stream attached to this turn (CC sessions only). Older
	// sessions persisted before this field landed don't carry it;
	// renderers tolerate undefined as "no tool data."
	toolEvents?: CCToolEvent[]
}

export type ChatVerbosity = 'short' | 'normal' | 'long'

// Per-session provider — picks the routing path used when sending a
// prompt. 'auto' (or undefined) defers to the global Settings → LLM
// routing (server Ollama + OpenRouter fallback per existing rules).
// 'claude-code' routes through the Claude Code subprocess on the
// server via the prompt-claude-code WS frame; the session must
// carry a claudeCodeSessionId so the SDK can resume the right
// thread on disk.
export type ChatProvider = 'auto' | 'claude-code'

export interface Session {
	id: string
	title: string
	createdAt: number
	lastActiveAt?: number
	turns: Turn[]
	// Per-session token-stream pacing (ms between glasses pushes during
	// generation). undefined → default 100; 0 → async mode (full reply
	// buffered on the phone, glasses show a thinking indicator until
	// done). Tunable from the chat detail knobs strip.
	tokenRateMs?: number
	// Reply length / structure preference. Picks one of three system
	// prompts at send time — short = 1-2 sentence quick answers,
	// normal = the default ~200/600 char cap, long = fuller responses
	// with detail and reasoning. undefined → 'normal'. Tunable per
	// session from the knobs strip.
	verbosity?: ChatVerbosity
	// Routing provider for this session's prompts. undefined → 'auto'.
	provider?: ChatProvider
	// When provider === 'claude-code', this is the on-disk Claude
	// Code session UUID (~/.claude/projects/<hash>/<id>.jsonl) that
	// the SDK resumes via --resume. Set once when the user picks a
	// CC session to drop into; never changes for that session's
	// lifetime. Ignored for non-CC providers.
	claudeCodeSessionId?: string
	// Working directory the Claude Code session was originally
	// created in. The SDK keys session JSONLs by encoded cwd, so
	// resuming requires the same cwd that produced the file —
	// without this, the SDK looks under the server's cwd, fails to
	// find the JSONL, and starts a fresh session (or returns nothing
	// at all). Captured from listClaudeCodeSessions when the user
	// picks an existing thread; left undefined for fresh sessions
	// (server falls back to its own cwd). Ignored for non-CC
	// providers.
	claudeCodeCwd?: string
	// Per-session model override for CC turns. When unset, falls
	// back to the global default in Settings → Claude Code (or the
	// SDK's own default when neither is set). Stored as the SDK's
	// model id string ('claude-opus-4-7', 'claude-sonnet-4-6',
	// 'claude-haiku-4-5-20251001'). Ignored for non-CC providers.
	model?: string
	// Per-session input mode for the chat detail textarea. 'text'
	// (default) is the standard typing surface. 'stt' surfaces a mic
	// button that drives useNutshellSTT — recording streams partial
	// transcripts into draftText live; the user reviews + commits
	// with Enter (or the existing single-tap on the glasses).
	// Toggle lives in the chat detail's KnobsRow.
	inputMode?: 'text' | 'stt'
}
