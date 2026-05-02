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

export interface Turn {
	id: string
	prompt: string
	reply: string
	createdAt: number
}

export type ChatVerbosity = 'short' | 'normal' | 'long'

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
}
