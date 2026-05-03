import { useSyncExternalStore } from 'react'
import type { ChatProvider, Session, Turn } from '../types'
import { getItem, setItem } from '../persistence'

// Phone-only sessions store. Mirrors the Items singleton in store.ts
// shape-wise (load on first read, persist on every mutation, sort by
// lastActiveAt) but lives separately because chat sessions are
// scratchpad-grade for v1 and don't share the notes-sync reconcile
// path. We can promote to server-backed once the LLM hop lands and
// sessions carry durable content worth syncing.

const SESSIONS_KEY = 'nutshell:sessions:items'

let sessions: Session[] | null = null
const listeners = new Set<() => void>()

function notify() {
	for (const l of listeners) l()
}

function sortByActive(items: Session[]): Session[] {
	return [...items].sort((a, b) => {
		const aKey = a.lastActiveAt ?? a.createdAt
		const bKey = b.lastActiveAt ?? b.createdAt
		if (bKey !== aKey) return bKey - aKey
		return b.createdAt - a.createdAt
	})
}

function load(): Session[] {
	if (sessions != null) return sessions
	const raw = getItem(SESSIONS_KEY)
	if (!raw) {
		sessions = []
		return sessions
	}
	try {
		const parsed = JSON.parse(raw)
		if (Array.isArray(parsed)) {
			sessions = sortByActive(parsed as Session[])
			return sessions
		}
	} catch {}
	sessions = []
	return sessions
}

function save(next: Session[]) {
	sessions = next
	setItem(SESSIONS_KEY, JSON.stringify(next))
	notify()
}

export function getSessions(): Session[] {
	return load()
}

export function useSessions(): Session[] {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l)
			return () => listeners.delete(l)
		},
		getSessions,
	)
}

export interface CreateSessionOptions {
	title?: string
	provider?: ChatProvider
	claudeCodeSessionId?: string
	claudeCodeCwd?: string
}

export function createSession(opts: CreateSessionOptions = {}): Session {
	const now = Date.now()
	const session: Session = {
		id: `session-${now}-${Math.random().toString(36).slice(2, 8)}`,
		title: opts.title?.trim() || nextDefaultSessionTitle(),
		createdAt: now,
		lastActiveAt: now,
		turns: [],
	}
	if (opts.provider && opts.provider !== 'auto') session.provider = opts.provider
	if (opts.claudeCodeSessionId) session.claudeCodeSessionId = opts.claudeCodeSessionId
	if (opts.claudeCodeCwd) session.claudeCodeCwd = opts.claudeCodeCwd
	const next = [session, ...load()]
	save(next)
	return session
}

// True when the title is the auto-assigned default ("Session",
// "Session(1)", etc.) and therefore safe to overwrite via the auto-
// rename-from-first-prompt path. Manual rename via renameSession()
// breaks out of this pattern, so once the user has titled a session
// we leave it alone.
export function isDefaultSessionTitle(title: string): boolean {
	if (title === 'Session') return true
	return /^Session\(\d+\)$/.test(title)
}

// Pick the next free name in the "Session" / "Session(1)" / "Session(2)"
// sequence — mirrors the macOS "Untitled (2)" pattern. First new
// session is just "Session"; thereafter we walk up looking for a
// number that's not already taken so existing sessions can be renamed
// without locking up the counter.
function nextDefaultSessionTitle(): string {
	const taken = new Set(load().map((s) => s.title))
	if (!taken.has('Session')) return 'Session'
	for (let i = 1; i < 10_000; i++) {
		const candidate = `Session(${i})`
		if (!taken.has(candidate)) return candidate
	}
	return `Session(${Date.now()})`
}

export function renameSession(id: string, title: string): Session[] {
	const items = load()
	const idx = items.findIndex((s) => s.id === id)
	if (idx < 0) return items
	const cleaned = title.trim()
	if (!cleaned || items[idx].title === cleaned) return items
	const next = [...items]
	next[idx] = { ...next[idx], title: cleaned }
	save(next)
	return next
}

export function removeSession(id: string): Session[] {
	const next = load().filter((s) => s.id !== id)
	save(next)
	return next
}

export function reorderSessions(fromIdx: number, toIdx: number): Session[] {
	const items = load()
	if (
		fromIdx < 0 ||
		fromIdx >= items.length ||
		toIdx < 0 ||
		toIdx >= items.length ||
		fromIdx === toIdx
	) {
		return items
	}
	const reordered = [...items]
	const [moved] = reordered.splice(fromIdx, 1)
	reordered.splice(toIdx, 0, moved)
	// Same lastActiveAt-stamp trick we use for notes — bake the user's
	// order into the sort keys so subsequent loads preserve it.
	const now = Date.now()
	const stamped = reordered.map((s, idx) => ({ ...s, lastActiveAt: now - idx }))
	save(stamped)
	return stamped
}

export function markSessionActive(id: string): Session[] {
	const items = load()
	const idx = items.findIndex((s) => s.id === id)
	if (idx < 0) return items
	const next = [...items]
	next[idx] = { ...next[idx], lastActiveAt: Date.now() }
	const sorted = sortByActive(next)
	save(sorted)
	return sorted
}

export function appendTurn(sessionId: string, turn: Turn): Session | null {
	const items = load()
	const idx = items.findIndex((s) => s.id === sessionId)
	if (idx < 0) return null
	const updated: Session = {
		...items[idx],
		turns: [...items[idx].turns, turn],
		lastActiveAt: Date.now(),
	}
	const next = [...items]
	next[idx] = updated
	const sorted = sortByActive(next)
	save(sorted)
	return updated
}

// Update fields on a single turn within a session. Used by the chat
// streaming flow to write the model's reply back onto an existing
// Turn once the stream finishes (mirrors patchQA in the notes store).
export function patchTurn(
	sessionId: string,
	turnId: string,
	patch: Partial<Turn>,
): Session | null {
	const items = load()
	const sIdx = items.findIndex((s) => s.id === sessionId)
	if (sIdx < 0) return null
	const tIdx = items[sIdx].turns.findIndex((t) => t.id === turnId)
	if (tIdx < 0) return null
	const updatedTurn: Turn = { ...items[sIdx].turns[tIdx], ...patch, id: turnId }
	const updatedSession: Session = {
		...items[sIdx],
		turns: items[sIdx].turns.map((t, i) => (i === tIdx ? updatedTurn : t)),
		lastActiveAt: Date.now(),
	}
	const next = [...items]
	next[sIdx] = updatedSession
	// Sort after patching so live updates (e.g. CC streaming partials)
	// bump the session toward the top of the list. appendTurn already
	// sorts; this matches that behaviour for in-place patches.
	save(sortByActive(next))
	return updatedSession
}

// Replace the entire turn list on a session. Used by the Claude Code
// import flow on first open of a resumed session — we read the
// on-disk .jsonl on the server and drop the parsed turns straight
// into the phone's Session. patchSession deliberately excludes
// `turns` so callers go through this explicit helper instead, making
// the bulk-write intent visible in code review.
export function seedTurns(sessionId: string, turns: Turn[]): Session | null {
	const items = load()
	const idx = items.findIndex((s) => s.id === sessionId)
	if (idx < 0) return null
	const updated: Session = {
		...items[idx],
		turns,
		lastActiveAt: Date.now(),
	}
	const next = [...items]
	next[idx] = updated
	save(next)
	return updated
}

// Reconcile local session.turns with a fetched view from the server's
// JSONL (used by the chat-detail polling loop for cross-device updates
// + completed-while-away recovery). Logic:
//
//   - fetched.length > local.length → server has new turns we don't
//     have. Replace local with fetched. The new turns came either
//     from another device touching the same session or from the
//     server's own SDK completing an orphaned in-flight turn.
//   - fetched.length === local.length → in sync. Leave alone (avoid
//     thrashing identity in case object refs would change).
//   - fetched.length < local.length → local has a turn the server
//     doesn't know about yet (just-committed locally, not yet
//     reflected in the JSONL the server returns; or, in phase 2, an
//     in-flight pending). Leave local alone.
//
// Returns the resulting Session, or null if the sessionId isn't
// known. No-op (returns existing) when nothing changed.
export function syncImportedTurns(sessionId: string, fetched: Turn[]): Session | null {
	const items = load()
	const idx = items.findIndex((s) => s.id === sessionId)
	if (idx < 0) return null
	const cur = items[idx]
	if (fetched.length <= cur.turns.length) return cur
	const updated: Session = {
		...cur,
		turns: fetched,
		lastActiveAt: Date.now(),
	}
	const next = [...items]
	next[idx] = updated
	save(next)
	return updated
}

// Update top-level fields on a session (title, tokenRateMs, etc.).
// Same shape as patchTurn but for the session itself; renameSession is
// the convenience wrapper for the title field.
export function patchSession(
	sessionId: string,
	patch: Partial<Omit<Session, 'id' | 'turns'>>,
): Session | null {
	const items = load()
	const idx = items.findIndex((s) => s.id === sessionId)
	if (idx < 0) return null
	const updated: Session = { ...items[idx], ...patch, id: sessionId }
	const next = [...items]
	next[idx] = updated
	save(next)
	return updated
}
