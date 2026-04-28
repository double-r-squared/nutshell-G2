import { useSyncExternalStore } from 'react'
import { friendlyMessage } from '../client/errors'

// Mirror of openrouter-errors but for Nutshell-server-side failures —
// /analyze rejections, /notes/upsert errors, /llm timeouts when the
// server's local Ollama is reachable but unhappy, server-driven WS
// frame decode failures. Surfaced in the NutshellServer card's
// Recent errors row so the user has a single place to look up what
// the server-side path saw.
//
// Errors clear on reload by design (diagnostic, not data).

export interface ServerErrorEntry {
	id: string
	at: number
	short: string
	detail?: string
}

const MAX = 5

let entries: ServerErrorEntry[] = []
const listeners = new Set<() => void>()

function notify() {
	for (const l of listeners) l()
}

export function getServerErrorLog(): ServerErrorEntry[] {
	return entries
}

export function pushServerError(err: unknown): void {
	const short = friendlyMessage(err)
	let detail: string | undefined
	if (err && typeof err === 'object' && 'status' in err && 'detail' in err) {
		const httpErr = err as { status: number; detail: string }
		detail = `HTTP ${httpErr.status}\n\n${httpErr.detail || '(no body)'}`
	} else if (err instanceof Error) {
		detail = err.message
	}
	const entry: ServerErrorEntry = {
		id: `srv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
		at: Date.now(),
		short,
		detail,
	}
	const next = [entry, ...entries]
	entries = next.length > MAX ? next.slice(0, MAX) : next
	notify()
}

export function dismissServerError(id: string): void {
	entries = entries.filter((e) => e.id !== id)
	notify()
}

export function clearServerErrors(): void {
	entries = []
	notify()
}

export function useServerErrors(): ServerErrorEntry[] {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l)
			return () => listeners.delete(l)
		},
		getServerErrorLog,
	)
}
