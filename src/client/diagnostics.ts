// Diagnostic helpers exposed in the Debug card. Each one POSTs an
// encrypted-envelope request to the active server and returns the
// decoded response so the Debug console can print it. Failure modes
// (no server / network drop / non-200) are surfaced as plain strings
// the caller pipes through console — no thrown errors leak out.

import { encryptedFetch } from './crypto'
import { getActiveServer } from './doc-session'

// /health is a plaintext GET (the only one) — used for at-a-glance
// "is the server up + what features does it advertise". Returns the
// parsed JSON or null on any failure.
export async function listServerFeatures(): Promise<Record<string, unknown> | null> {
	const server = getActiveServer()
	if (!server) return null
	const base = server.url.replace(/\/$/, '')
	try {
		const res = await fetch(`${base}/health`)
		if (!res.ok) return null
		const body = await res.json()
		if (body && typeof body === 'object' && body.features && typeof body.features === 'object') {
			return body.features as Record<string, unknown>
		}
		return null
	} catch {
		return null
	}
}

// /admin/restart hot-restarts the server (close listeners + re-listen,
// no process exit). Brief WS disconnect; existing clients reconnect via
// their normal backoff.
export async function restartServer(): Promise<{ ok: boolean; reason?: string }> {
	const server = getActiveServer()
	if (!server) return { ok: false, reason: 'no server connected' }
	const base = server.url.replace(/\/$/, '')
	try {
		const res = await encryptedFetch(`${base}/admin/restart`, server.key, {})
		if (res.status !== 200) {
			return { ok: false, reason: `server returned ${res.status}` }
		}
		return { ok: true }
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err)
		return { ok: false, reason: message }
	}
}
