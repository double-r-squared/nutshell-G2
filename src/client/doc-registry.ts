// Single-server registry. Per the locked architecture (one phone, one
// server, many clients), the phone persists at most one ServerEntry.
//
// Storage key is still the legacy `nutshell:doc-servers` (a JSON array) so
// users upgrading from earlier versions don't lose their connection. On
// load we accept either form: an array of entries (legacy) or a single
// entry object (new). Writes always emit the single-entry form going
// forward.

import { getItem, setItem, removeItem } from '../persistence'
import type { ServerEntry } from '../types'

const SERVER_KEY = 'nutshell:doc-servers'

function parseStored(raw: string | null): ServerEntry | null {
	if (!raw) return null
	let parsed: unknown
	try {
		parsed = JSON.parse(raw)
	} catch {
		return null
	}
	// Legacy: array of entries. Take the first valid one.
	if (Array.isArray(parsed)) {
		const first = parsed.find((e) => isValidEntry(e))
		return first ? (first as ServerEntry) : null
	}
	if (isValidEntry(parsed)) return parsed as ServerEntry
	return null
}

function isValidEntry(e: unknown): boolean {
	if (!e || typeof e !== 'object') return false
	const r = e as Record<string, unknown>
	return (
		typeof r.id === 'string' &&
		typeof r.name === 'string' &&
		typeof r.url === 'string' &&
		typeof r.key === 'string'
	)
}

export function getDocServer(): ServerEntry | null {
	return parseStored(getItem(SERVER_KEY))
}

function setDocServer(entry: ServerEntry): void {
	setItem(SERVER_KEY, JSON.stringify(entry))
}

export function clearDocServer(): void {
	removeItem(SERVER_KEY)
}

// ── Legacy-compat shims ─────────────────────────────────────────────────────
// Used by the few remaining call sites that haven't been updated to the
// single-server API. These collapse to the same underlying single slot.

export function loadDocServers(): ServerEntry[] {
	const e = getDocServer()
	return e ? [e] : []
}

export function addDocServer(entry: ServerEntry): void {
	// "Add" semantics in single-server world = replace.
	setDocServer(entry)
}

