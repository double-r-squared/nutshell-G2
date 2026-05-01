// Notes-sync — reconcile local notes against the server's authoritative
// store, force-upload any local-only items, and report any server-only
// items so main.ts can prompt the user.
//
// Architecture (force-push-all model — see roadmap):
//
//   On boot / reconnect:
//     1. POST /notes      → server's metadata list
//     2. for each local item: POST /notes/upsert (idempotent)
//     3. server-only ids = serverList ids minus local ids
//     4. caller decides what to do with server-only ids (prompt UI)
//
//   On ingest while server connected: POST /notes/upsert in background.
//     If it fails, the item still sits in localStorage and gets caught by
//     the next reconcile. No queue, no dirty flag.
//
//   On delete while server connected: POST /notes/delete inline. Fail-fast
//     if the server is unreachable — caller surfaces an error toast.
//
// This module is only useful when a server is connected. The accessors
// silently no-op (and return null/empty) when not. main.ts checks
// `getActiveServer()` before invoking sync paths.

import { encryptedFetch } from './crypto'
import { getActiveServer } from './doc-session'
import { getItem, setItem } from '../persistence'
import type { Item } from '../types'

// Auto-sync toggle. When ON (default), reconcile fetches server-only
// notes silently and shows a brief "Syncing…" overlay. When OFF,
// the user gets the SyncDiscardFlow modal as before so they can
// pick per-note. Stored in bridge persistence so it survives the
// webview being repackaged.
const AUTO_SYNC_KEY = 'nutshell:notes:auto-sync'

export function getAutoSync(): boolean {
	const raw = getItem(AUTO_SYNC_KEY)
	if (raw == null) return true        // default ON
	return raw === 'true'
}

export function setAutoSync(value: boolean): void {
	setItem(AUTO_SYNC_KEY, value ? 'true' : 'false')
}

// Fetch the last non-empty line of either the server or updater log
// from the connected server's /logs/peek endpoint. Returns null when
// no server is connected or the request fails. Empty string for
// `line` means the file exists but had no non-empty lines yet.
export async function peekServerLog(
	kind: 'server' | 'updater',
): Promise<{ line: string; path: string | null } | null> {
	const server = getActiveServer()
	if (!server) return null
	const base = server.url.replace(/\/$/, '')
	try {
		const res = await encryptedFetch(`${base}/logs/peek`, server.key, { kind })
		if (res.status !== 200) return null
		const body = JSON.parse(res.plaintext) as { line?: unknown; path?: unknown }
		return {
			line: typeof body.line === 'string' ? body.line : '',
			path: typeof body.path === 'string' ? body.path : null,
		}
	} catch {
		return null
	}
}

// ── Wire shapes ──────────────────────────────────────────────────────────────

interface NoteSummary {
	id: string
	title: string
	type: 'short' | 'long'
	createdAt: number
	updatedAt: number
	qaCount: number
}

interface ReconcileResult {
	uploaded: number              // count of local items pushed to server
	serverOnly: NoteSummary[]     // items the server has that the phone doesn't
	failed: number                // count of upserts that hit a network error
	skipped: boolean              // true if no server is connected
}

// ── Module-level encrypted helpers ───────────────────────────────────────────

async function listServerNotes(): Promise<NoteSummary[] | null> {
	const server = getActiveServer()
	if (!server) return null
	const base = server.url.replace(/\/$/, '')
	const res = await encryptedFetch(`${base}/notes`, server.key, {})
	if (res.status !== 200) return null
	try {
		return JSON.parse(res.plaintext) as NoteSummary[]
	} catch {
		return null
	}
}

async function upsertNoteRemote(item: Item): Promise<boolean> {
	const server = getActiveServer()
	if (!server) return false
	const base = server.url.replace(/\/$/, '')
	const res = await encryptedFetch(
		`${base}/notes/upsert`,
		server.key,
		item,
	)
	return res.status === 200
}

// ── Public API ───────────────────────────────────────────────────────────────

/**
 * Push every local item to the server, then return the IDs the server has
 * that the phone doesn't. Caller (main.ts) prompts the user about the
 * server-only set.
 *
 * Force-push semantics: re-upserting an unchanged note is a no-op on the
 * server (rewrites identical JSON). For a single user with ~100 notes, the
 * full push is a few hundred KB — cheap.
 */
export async function reconcileWithServer(localItems: Item[]): Promise<ReconcileResult> {
	const server = getActiveServer()
	if (!server) {
		return { uploaded: 0, serverOnly: [], failed: 0, skipped: true }
	}

	const serverList = await listServerNotes()
	if (!serverList) {
		console.warn('[notes-sync] /notes failed; aborting reconcile')
		return { uploaded: 0, serverOnly: [], failed: 0, skipped: true }
	}

	let uploaded = 0
	let failed = 0

	// Force-push every local item. Idempotent on the server side.
	for (const item of localItems) {
		const ok = await upsertNoteRemote(item)
		if (ok) uploaded++
		else failed++
	}

	const localIds = new Set(localItems.map((i) => i.id))
	// All server items not present locally count as serverOnly. Welcome
	// flows through this list like any other note now (server 0.10.0+
	// rewrites the welcome on every restart from a template — there's
	// no persistent "I dismissed this" state to enforce, and the auto-
	// sync toggle handles the fetch silently when on).
	const serverOnly = serverList.filter((s) => !localIds.has(s.id))

	console.info(
		`[notes-sync] reconcile — ${uploaded} pushed${failed ? `, ${failed} failed` : ''}, ` +
			`${serverOnly.length} server-only`,
	)
	return { uploaded, serverOnly, failed, skipped: false }
}

/**
 * Background single-item upsert called from `addItem` / QA append. No-op
 * when no server is connected. Failures are silent — the next reconcile
 * picks them up.
 */
export async function persistNote(item: Item): Promise<void> {
	const server = getActiveServer()
	if (!server) return
	try {
		const ok = await upsertNoteRemote(item)
		if (!ok) console.warn(`[notes-sync] background upsert failed for ${item.id}`)
	} catch (err) {
		console.warn(`[notes-sync] background upsert threw: ${err instanceof Error ? err.message : err}`)
	}
}

/**
 * Delete a note from the server. Returns true on success. Caller deletes
 * locally regardless — see roadmap "Delete online = atomic both sides,
 * fail-fast if server unreachable" — and surfaces an error if this returns
 * false while the server is supposed to be connected.
 */
export async function deleteNoteRemote(id: string): Promise<boolean> {
	const server = getActiveServer()
	if (!server) return false
	const base = server.url.replace(/\/$/, '')
	try {
		const res = await encryptedFetch(`${base}/notes/delete`, server.key, { id })
		return res.status === 200
	} catch {
		return false
	}
}

/**
 * Fetch a single note's full content. Used after a Sync prompt where the
 * user opted to download server-only notes back to this phone.
 */
export async function fetchNoteRemote(id: string): Promise<Item | null> {
	const server = getActiveServer()
	if (!server) return null
	const base = server.url.replace(/\/$/, '')
	const res = await encryptedFetch(`${base}/note`, server.key, { id })
	if (res.status !== 200) return null
	try {
		return JSON.parse(res.plaintext) as Item
	} catch {
		return null
	}
}
