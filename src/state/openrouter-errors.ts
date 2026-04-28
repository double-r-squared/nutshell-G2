import { useSyncExternalStore } from 'react'
import { friendlyMessage } from '../client/errors'

// In-memory FIFO log of OpenRouter call failures, surfaced in the
// OpenRouter card so the user can see what's been going wrong without
// leaving Settings. Capped at MAX so the card doesn't grow forever; the
// oldest entry is dropped on overflow.
//
// State lives outside the React tree (singleton) because the producers
// — callOpenRouter() in client.ts, the fetchUsage probe in the card —
// aren't React components, and we want a consistent feed regardless of
// what's mounted at the moment of failure.
//
// Errors clear on reload by design (diagnostic, not data). If you needed
// persistence you'd already have copied the message somewhere.

export interface OpenRouterErrorEntry {
	id: string
	at: number
	/** Short, user-facing label (already passed through friendlyMessage). */
	short: string
	/** Long form for the inline expand: HTTP status, response body, etc. */
	detail?: string
}

const MAX = 5

let entries: OpenRouterErrorEntry[] = []
const listeners = new Set<() => void>()

function notify() {
	for (const l of listeners) l()
}

export function getErrorLog(): OpenRouterErrorEntry[] {
	return entries
}

// Captures any error from an OpenRouter-bound call. Pulls a short label
// from friendlyMessage; for OpenRouterHttpError specifically we include
// status + detail in the expandable body. The producer doesn't need to
// know what went wrong — just hand us the error object.
export function pushOpenRouterError(err: unknown): void {
	const short = friendlyMessage(err)
	let detail: string | undefined
	if (err && typeof err === 'object' && 'status' in err && 'detail' in err) {
		const httpErr = err as { status: number; detail: string }
		detail = `HTTP ${httpErr.status}\n\n${httpErr.detail || '(no body)'}`
	} else if (err instanceof Error) {
		detail = err.message
	}
	const entry: OpenRouterErrorEntry = {
		id: `or-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
		at: Date.now(),
		short,
		detail,
	}
	// FIFO: drop the oldest if we'd exceed MAX. New entries go on top so
	// the most recent error is the first one the user sees.
	const next = [entry, ...entries]
	entries = next.length > MAX ? next.slice(0, MAX) : next
	notify()
}

export function dismissOpenRouterError(id: string): void {
	entries = entries.filter((e) => e.id !== id)
	notify()
}

export function clearOpenRouterErrors(): void {
	entries = []
	notify()
}

export function useOpenRouterErrors(): OpenRouterErrorEntry[] {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l)
			return () => listeners.delete(l)
		},
		getErrorLog,
	)
}
