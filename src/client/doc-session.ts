import { parseMarkdownSections } from '../data-stream/markdown'
import type { FileEntry, Item, ServerEntry } from '../types'
import { encryptedFetch, encryptedFrame, decryptFrame } from './crypto'
import {
	markServerDisconnected,
	markServerReconnected,
} from '../state/server-updating'

// ── Public types ──────────────────────────────────────────────────────────────

export interface ProjectSummary {
	serverId: string
	projectId: string
	name: string
	fileCount: number
}

export interface DocSessionState {
	serverId: string
	status: 'connecting' | 'connected' | 'error'
	errorMessage?: string
	projects: ProjectSummary[]
	/** Server build identity, captured from /health on connect. Used by the
	 *  Settings card and the bug-report dialog. Both fields are optional —
	 *  pre-0.7.x servers don't return them. */
	version?: string
	gitSha?: string
}

// Event emitted when the server relays a URL from the browser extension.
// URLs are global — not tied to any project.
type UrlEventHandler = (event: {
	serverId: string
	url: string
	title?: string
	/** Browser extension flagged this URL as "prefer local LLM". The phone
	 *  upgrades the ingest to hard-prefer-local mode (still honoring the
	 *  master use-server-llm toggle as a veto). */
	preferLocalLlm?: boolean
}) => void

// Event emitted when the server relays an `ingest-progress` frame from
// another client (browser extension as of 0.6.0). Lets the phone surface
// "extension: rummaging…" in its IngestStatus slot without participating
// in the work itself.
type IngestProgressEventHandler = (event: {
	serverId: string
	kind: 'idle' | 'loading' | 'success' | 'warning' | 'error'
	source: 'phone' | 'extension'
	label?: string
	message?: string
}) => void

let globalUrlHandler: UrlEventHandler | null = null
let globalIngestProgressHandler: IngestProgressEventHandler | null = null

export function setUrlEventHandler(fn: UrlEventHandler | null) {
	globalUrlHandler = fn
}

export function setIngestProgressHandler(fn: IngestProgressEventHandler | null) {
	globalIngestProgressHandler = fn
}

// ── Item key helpers ──────────────────────────────────────────────────────────
//
// A doc item's id is `doc:<serverId>:<projectId>:<fileId>`. Server + project
// are UUIDs (no colons). File IDs are POSIX paths (colons are rare but not
// impossible, so we preserve anything after the third segment verbatim).

function docItemKey(serverId: string, projectId: string, fileId: string): string {
	return `doc:${serverId}:${projectId}:${fileId}`
}

export function isDocItem(id: string): boolean {
	return id.startsWith('doc:')
}

export function isStubItem(item: Item): boolean {
	return item.sections[0]?.content === 'Fetching file...'
}

export function makeStubItem(serverId: string, projectId: string, file: FileEntry): Item {
	return {
		id: docItemKey(serverId, projectId, file.id),
		title: file.title,
		type: 'long',
		createdAt: file.modifiedAt,
		sections: [{ heading: 'Loading', content: 'Fetching file...' }],
	}
}

// ── Internal session ──────────────────────────────────────────────────────────

interface ProjectState {
	id: string
	name: string
	files: FileEntry[]
	items: Map<string, Item>
}

interface DocSession {
	entry: ServerEntry
	status: 'connecting' | 'connected' | 'error'
	errorMessage?: string
	projects: Map<string, ProjectState>
	ws: WebSocket | null
	wsReconnectTimer: ReturnType<typeof setTimeout> | undefined
	wsReconnectDelay: number
	features: { url: boolean; llm: boolean; llmModel?: string; multiProject: boolean }
	version?: string
	gitSha?: string
	// Tracks whether this session's WS has ever completed the welcome
	// handshake. Used by the heuristic update-detection path: a WS
	// close from a previously-authed session signals "server may be
	// restarting." On the next welcome we treat it as a reconnect and
	// re-fetch /health to compare versions.
	wasAuthed?: boolean
}

const WS_MIN_DELAY = 1_000
const WS_MAX_DELAY = 30_000

const sessions = new Map<string, DocSession>()
const updateCallbacks = new Map<string, () => void>()

function notify(serverId: string) {
	updateCallbacks.get(serverId)?.()
}

// ── Session lifecycle ─────────────────────────────────────────────────────────

export async function connectServer(entry: ServerEntry, onUpdate: () => void): Promise<void> {
	disconnectServer(entry.id)

	updateCallbacks.set(entry.id, onUpdate)

	const session: DocSession = {
		entry,
		status: 'connecting',
		projects: new Map(),
		ws: null,
		wsReconnectTimer: undefined,
		wsReconnectDelay: WS_MIN_DELAY,
		features: { url: true, llm: false, multiProject: false },
	}
	sessions.set(entry.id, session)
	notify(entry.id)

	const base = entry.url.replace(/\/$/, '')

	console.info(`[connect] "${entry.name}" at ${base}`)

	try {
		const healthRes = await fetch(`${base}/health`)
		if (!healthRes.ok) throw new Error(`health check failed (${healthRes.status})`)
		const health = (await healthRes.json()) as {
			ok?: boolean
			name?: string
			version?: string
			gitSha?: string
			features?: {
				url?: boolean
				llm?: boolean
				llmModel?: string
				multiProject?: boolean
			}
		}
		session.features = {
			url: health.features?.url !== false,
			llm: !!health.features?.llm,
			llmModel: health.features?.llmModel,
			multiProject: !!health.features?.multiProject,
		}
		session.version = health.version
		session.gitSha = health.gitSha
		const featList = [
			session.features.url && 'url-relay',
			session.features.llm && `llm(${session.features.llmModel ?? 'unknown'})`,
			session.features.multiProject && 'multi-project',
		].filter(Boolean).join(', ')
		const buildTag = session.version
			? `v${session.version}${session.gitSha ? `+${session.gitSha}` : ''}`
			: 'unknown build'
		console.info(`[health] ok — "${health.name ?? 'server'}" · ${buildTag} · features: ${featList || 'base only'}`)

		const ping = await encryptedFetch(`${base}/ping`, entry.key, {})
		if (ping.status === 401) {
			console.error(`[auth] key rejected by "${entry.name}" — check that the API key matches the server`)
			throw new Error('API key rejected by server')
		}
		if (ping.status !== 200) throw new Error(`ping failed (${ping.status})`)
		console.info(`[auth] key accepted — session authenticated`)

		await refreshProjects(session)

		const projSummary = [...session.projects.values()]
			.map((p) => `"${p.name}" (${p.files.length} file${p.files.length !== 1 ? 's' : ''})`)
			.join(', ')
		console.info(
			`[projects] ${session.projects.size} project${session.projects.size !== 1 ? 's' : ''}: ${projSummary || '(none yet — register via VS Code extension)'}`,
		)

		session.status = 'connected'
		notify(entry.id)
		console.info(`[connect] connected to "${entry.name}"`)
		// Catch the "server-updating state was set, server is now back"
		// case from any path that goes through connectServer — manual
		// disconnect+reconnect, app-open with persisted-updating state,
		// retry after error. The singleton's guard makes this a no-op
		// when no update is in flight; otherwise it compares version
		// and either resolves to success-fade or silent-clears.
		markServerReconnected(session.version)
	} catch (err) {
		session.status = 'error'
		session.errorMessage = err instanceof Error ? err.message : String(err)
		notify(entry.id)
		if (!session.errorMessage.includes('rejected')) {
			console.error(`[connect] failed to connect to "${entry.name}": ${session.errorMessage}`)
		}
		return
	}

	openWebSocket(session)
}

async function refreshProjects(session: DocSession): Promise<void> {
	const base = session.entry.url.replace(/\/$/, '')
	const res = await encryptedFetch(`${base}/projects`, session.entry.key, {})
	if (res.status !== 200) throw new Error(`/projects failed (${res.status})`)
	const list = JSON.parse(res.plaintext) as Array<{ id: string; name: string }>

	const next = new Map<string, ProjectState>()
	for (const p of list) {
		const existing = session.projects.get(p.id)
		const files = existing?.files ?? []
		const items = existing?.items ?? new Map<string, Item>()
		next.set(p.id, { id: p.id, name: p.name, files, items })
	}
	session.projects = next

	// Fetch initial file list for any project we don't have files for.
	for (const proj of session.projects.values()) {
		if (proj.files.length === 0) {
			const filesRes = await encryptedFetch(`${base}/files`, session.entry.key, {
				projectId: proj.id,
			})
			if (filesRes.status === 200) {
				proj.files = JSON.parse(filesRes.plaintext) as FileEntry[]
			}
		}
	}
}

export function disconnectServer(serverId: string): void {
	const session = sessions.get(serverId)
	if (!session) return
	clearWsTimer(session)
	if (session.ws) {
		session.ws.onclose = null
		session.ws.close()
		session.ws = null
	}
	sessions.delete(serverId)
	updateCallbacks.delete(serverId)
}

export function getSessionState(serverId: string): DocSessionState | undefined {
	const s = sessions.get(serverId)
	if (!s) return undefined
	return {
		serverId: s.entry.id,
		status: s.status,
		errorMessage: s.errorMessage,
		version: s.version,
		gitSha: s.gitSha,
		projects: [...s.projects.values()].map((p) => ({
			serverId: s.entry.id,
			projectId: p.id,
			name: p.name,
			fileCount: p.files.length,
		})),
	}
}

export function getAllSessionStates(): DocSessionState[] {
	return [...sessions.values()].map((s) => ({
		serverId: s.entry.id,
		status: s.status,
		errorMessage: s.errorMessage,
		version: s.version,
		gitSha: s.gitSha,
		projects: [...s.projects.values()].map((p) => ({
			serverId: s.entry.id,
			projectId: p.id,
			name: p.name,
			fileCount: p.files.length,
		})),
	}))
}

// Phone-driven project removal. POSTs /projects/unregister with the
// project id; the server's WS broadcast (project-unregistered) echoes
// back and the existing handler in this file removes the entry from
// the local sessions cache, so the UI rerender comes for free. The
// local fallback below covers cases where the WS round-trip drops or
// the user is editing while disconnected.
export async function unregisterProject(
	serverId: string,
	projectId: string,
): Promise<{ ok: boolean; reason?: string }> {
	const session = sessions.get(serverId)
	if (!session) return { ok: false, reason: 'server not connected' }
	const base = session.entry.url.replace(/\/$/, '')
	try {
		const res = await encryptedFetch(
			`${base}/projects/unregister`,
			session.entry.key,
			{ id: projectId },
		)
		if (res.status !== 200) {
			return { ok: false, reason: `server returned ${res.status}` }
		}
		// Optimistic local removal — WS echo will also do this but we
		// don't want a stale UI if the echo never lands. notify(serverId)
		// fans the change out through the same channel project-registered /
		// project-unregistered events use.
		session.projects.delete(projectId)
		notify(serverId)
		return { ok: true }
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err)
		return { ok: false, reason: message }
	}
}

// Flat list of every project across every connected server. Used by the glasses
// home list to render one row per project.
export function listAllProjects(): ProjectSummary[] {
	const out: ProjectSummary[] = []
	for (const s of sessions.values()) {
		if (s.status !== 'connected') continue
		for (const p of s.projects.values()) {
			out.push({
				serverId: s.entry.id,
				projectId: p.id,
				name: p.name,
				fileCount: p.files.length,
			})
		}
	}
	return out
}

export function getProjectFiles(serverId: string, projectId: string): FileEntry[] {
	return sessions.get(serverId)?.projects.get(projectId)?.files ?? []
}

// Returns the first connected session whose server reports features.llm.
// Used by client.ts to route generateItem through local Ollama.
export function getLlmCapableServer():
	| { url: string; key: string; serverId: string; name: string; model?: string }
	| null {
	for (const s of sessions.values()) {
		if (s.status === 'connected' && s.features.llm) {
			return {
				url: s.entry.url,
				key: s.entry.key,
				serverId: s.entry.id,
				name: s.entry.name,
				model: s.features.llmModel,
			}
		}
	}
	return null
}

// In single-server mode there is at most one connected session. Used by
// `notes-sync.ts` to call /notes endpoints — doesn't require an LLM-capable
// server, just a connected one.
export function getActiveServer():
	| { url: string; key: string; serverId: string; name: string }
	| null {
	for (const s of sessions.values()) {
		if (s.status === 'connected') {
			return {
				url: s.entry.url,
				key: s.entry.key,
				serverId: s.entry.id,
				name: s.entry.name,
			}
		}
	}
	return null
}

// ── Content fetching ──────────────────────────────────────────────────────────

export async function fetchFileContent(
	serverId: string,
	projectId: string,
	fileId: string,
): Promise<Item | null> {
	const session = sessions.get(serverId)
	if (!session || session.status !== 'connected') return null
	const project = session.projects.get(projectId)
	if (!project) return null

	const cached = project.items.get(fileId)
	if (cached && !isStubItem(cached)) return cached

	const base = session.entry.url.replace(/\/$/, '')
	try {
		const res = await encryptedFetch(`${base}/file`, session.entry.key, {
			projectId,
			id: fileId,
		})
		if (res.status !== 200) return null
		const markdown = res.plaintext
		const file = project.files.find((f) => f.id === fileId)
		const partial = parseMarkdownSections(markdown, file?.title ?? fileId)
		const item: Item = {
			id: docItemKey(serverId, projectId, fileId),
			createdAt: file?.modifiedAt ?? Date.now(),
			...partial,
		}
		project.items.set(fileId, item)
		return item
	} catch {
		return null
	}
}

export function getCachedDocItem(
	serverId: string,
	projectId: string,
	fileId: string,
): Item | undefined {
	return sessions.get(serverId)?.projects.get(projectId)?.items.get(fileId)
}

// ── WebSocket ─────────────────────────────────────────────────────────────────

function openWebSocket(session: DocSession) {
	clearWsTimer(session)
	const base = session.entry.url.replace(/\/$/, '').replace(/^http/, 'ws')
	const ws = new WebSocket(`${base}/events`)
	session.ws = ws

	ws.onopen = async () => {
		try {
			const frame = await encryptedFrame({ type: 'hello' }, session.entry.key)
			ws.send(frame)
			session.wsReconnectDelay = WS_MIN_DELAY
			console.info(`[ws] open — hello sent to "${session.entry.name}"`)
		} catch {
			ws.close()
		}
	}

	ws.onmessage = async (event: MessageEvent) => {
		try {
			const msg = await decryptFrame(event.data as string, session.entry.key)
			await handleWsMessage(session, msg)
			notify(session.entry.id)
		} catch {
			// Drop undecryptable frames silently.
		}
	}

	ws.onclose = () => {
		session.ws = null
		// Heuristic update-detection: a close from a previously-authed
		// session signals "server may be restarting." Mark the singleton
		// so the banner shows. Reconnect path compares versions and
		// either confirms the update or clears silently.
		//
		// Important: we DON'T reset wasAuthed here. The flag's purpose
		// is "has THIS session ever completed auth?" — if yes, the next
		// welcome we receive should be treated as a reconnect (and
		// trigger refetchVersionAndResolve). Resetting it would make
		// every reconnect look like a first-time auth, leaving the
		// updating banner orphaned.
		if (session.wasAuthed && sessions.has(session.entry.id)) {
			markServerDisconnected(session.version)
		}
		if (sessions.has(session.entry.id)) {
			console.warn(`[ws] closed — reconnecting to "${session.entry.name}" in ${session.wsReconnectDelay}ms`)
			scheduleReconnect(session)
		}
	}

	ws.onerror = () => {
		ws.close()
	}
}

function scheduleReconnect(session: DocSession) {
	session.wsReconnectTimer = setTimeout(() => {
		session.wsReconnectDelay = Math.min(session.wsReconnectDelay * 2, WS_MAX_DELAY)
		if (sessions.has(session.entry.id)) openWebSocket(session)
	}, session.wsReconnectDelay)
}

function clearWsTimer(session: DocSession) {
	if (session.wsReconnectTimer !== undefined) {
		clearTimeout(session.wsReconnectTimer)
		session.wsReconnectTimer = undefined
	}
}

// Re-fetch /health on a WS reconnect so we know the server's current
// version, then hand it to the server-updating singleton to decide
// success-or-silent-clear. Tolerates network failures (returns
// undefined → silent clear) so a stuck banner is impossible.
async function refetchVersionAndResolve(session: DocSession): Promise<void> {
	const base = session.entry.url.replace(/\/$/, '')
	let newVersion: string | undefined
	try {
		const res = await fetch(`${base}/health`)
		if (res.ok) {
			const health = (await res.json()) as { version?: string; gitSha?: string }
			if (typeof health.version === 'string') {
				session.version = health.version
				if (typeof health.gitSha === 'string') session.gitSha = health.gitSha
				newVersion = health.version
			}
		}
	} catch {
		// Swallow — markServerReconnected(undefined) clears the state silently.
	}
	markServerReconnected(newVersion)
}

async function handleWsMessage(session: DocSession, msg: unknown): Promise<void> {
	if (!msg || typeof msg !== 'object') return
	const m = msg as Record<string, unknown>
	const type = m.type as string

	if (type === 'welcome') {
		// If wasAuthed was already set, this is a reconnect — the WS
		// dropped and came back. Refetch /health to compare versions and
		// either resolve the update (banner → success) or clear silently.
		const isReconnect = session.wasAuthed === true
		session.wasAuthed = true
		if (isReconnect) {
			void refetchVersionAndResolve(session)
		}
		// welcome now includes full project list; refresh to keep in sync
		const projects = Array.isArray(m.projects) ? (m.projects as Array<{ id: string; name: string }>) : []
		console.info(`[ws] welcome from "${session.entry.name}" — ${projects.length} project${projects.length !== 1 ? 's' : ''} on server`)
		if (projects.length > 0) {
			// Align session.projects with the welcome payload
			const next = new Map<string, ProjectState>()
			for (const p of projects) {
				const existing = session.projects.get(p.id)
				next.set(p.id, {
					id: p.id,
					name: p.name,
					files: existing?.files ?? [],
					items: existing?.items ?? new Map(),
				})
			}
			session.projects = next
			// Fetch files for newly-appeared projects
			const base = session.entry.url.replace(/\/$/, '')
			for (const proj of session.projects.values()) {
				if (proj.files.length === 0) {
					const filesRes = await encryptedFetch(`${base}/files`, session.entry.key, {
						projectId: proj.id,
					})
					if (filesRes.status === 200) {
						proj.files = JSON.parse(filesRes.plaintext) as FileEntry[]
					}
				}
			}
		}
		return
	}

	// Pre-shutdown signal from the auto-updater: "I'm about to restart."
	// Drives the ServerUpdatingBanner (and Overlay if user-initiated)
	// to appear BEFORE the WS disconnects, instead of inferring from
	// the eventual close. The WS-close path further down still fires
	// markServerDisconnected as a fallback; the singleton's idempotent
	// guard prevents double-set.
	if (type === 'server-status') {
		const rawKind = typeof m.kind === 'string' ? m.kind : ''
		if (rawKind === 'server-updating') {
			const label = typeof m.label === 'string' ? m.label : undefined
			console.info(
				`[ws] server-updating signal${label ? ` — ${label}` : ''}`,
			)
			markServerDisconnected(session.version)
		}
		return
	}

	if (type === 'url') {
		const url = typeof m.url === 'string' ? m.url.trim() : ''
		if (!url) return
		const title = typeof m.title === 'string' ? m.title : undefined
		const preferLocalLlm = m.preferLocalLlm === true ? true : undefined
		const hint = preferLocalLlm ? ' · prefer-local' : ''
		console.info(`[ws] url relay — ${url}${title ? ` ("${title}")` : ''}${hint}`)
		globalUrlHandler?.({ serverId: session.entry.id, url, title, preferLocalLlm })
		return
	}

	// Cross-client ingest progress relay. Server emits these in response
	// to POST /broadcast-status from a sibling client (the browser
	// extension when it's running its own ingest pipeline).
	if (type === 'ingest-progress') {
		const VALID_KINDS = ['idle', 'loading', 'success', 'warning', 'error'] as const
		const VALID_SOURCES = ['phone', 'extension'] as const
		const rawKind = typeof m.kind === 'string' ? m.kind : ''
		const rawSource = typeof m.source === 'string' ? m.source : ''
		const kind = VALID_KINDS.find((k) => k === rawKind)
		const source = VALID_SOURCES.find((s) => s === rawSource)
		if (!kind || !source) return
		const label = typeof m.label === 'string' ? m.label : undefined
		const message = typeof m.message === 'string' ? m.message : undefined
		console.info(
			`[ws] ingest-progress — ${source} ${kind}${label ? ` "${label}"` : ''}`,
		)
		globalIngestProgressHandler?.({
			serverId: session.entry.id,
			kind,
			source,
			label,
			message,
		})
		return
	}

	if (type === 'project-registered') {
		const id = typeof m.id === 'string' ? m.id : ''
		const pname = typeof m.name === 'string' ? m.name : id
		if (!id) return
		console.info(`[ws] project-registered "${pname}" (id=${id.slice(0, 8)})`)
		if (!session.projects.has(id)) {
			session.projects.set(id, { id, name: pname, files: [], items: new Map() })
		} else {
			const existing = session.projects.get(id)!
			existing.name = pname
		}
		// Fetch its files
		const base = session.entry.url.replace(/\/$/, '')
		const filesRes = await encryptedFetch(`${base}/files`, session.entry.key, {
			projectId: id,
		})
		if (filesRes.status === 200) {
			const proj = session.projects.get(id)
			if (proj) proj.files = JSON.parse(filesRes.plaintext) as FileEntry[]
		}
		return
	}

	if (type === 'project-unregistered') {
		const id = typeof m.id === 'string' ? m.id : ''
		if (!id) return
		console.info(`[ws] project-unregistered ${id.slice(0, 8)}`)
		session.projects.delete(id)
		return
	}

	// Note events (note-added / note-updated / note-removed) are accepted
	// by the wire format but not acted on by the phone. Deletions only
	// originate from the phone, and adds/updates would only echo our own
	// upserts in the single-phone model. They fall through to the file-
	// event guard below, which discards anything without a projectId.

	// File events — scoped to a project
	const projectId = typeof m.projectId === 'string' ? m.projectId : ''
	const id = m.id as string
	if (!id || !projectId) return
	const proj = session.projects.get(projectId)
	if (!proj) return

	if (type === 'file-added') {
		const file: FileEntry = {
			id,
			name: (m.name as string) || id,
			title: (m.name as string) || id,
			folder: (m.folder as string) || '',
			path: id,
			modifiedAt: Date.now(),
			size: 0,
		}
		const idx = proj.files.findIndex((f) => f.id === id)
		if (idx >= 0) proj.files[idx] = file
		else proj.files.push(file)
	} else if (type === 'file-updated') {
		proj.items.delete(id)
		const idx = proj.files.findIndex((f) => f.id === id)
		if (idx >= 0) {
			proj.files[idx] = { ...proj.files[idx], modifiedAt: Date.now() }
		}
	} else if (type === 'file-removed') {
		proj.files = proj.files.filter((f) => f.id !== id)
		proj.items.delete(id)
	}
}
