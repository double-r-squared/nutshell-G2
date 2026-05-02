// Claude Code client — wraps the server's /claude-code/status and
// /claude-code/sessions endpoints. Both go through encryptedFetch so
// the PSK envelope holds, same as every other server call.
//
// Status: lets the chat detail pane render a "Claude Code unavailable
// on this server" hint when the user picks the CC provider but the
// server can't run it (SDK missing, no ~/.claude/projects, etc.).
//
// Sessions: feeds the "+ New Claude Code session" picker — phone shows
// the on-disk session list, user picks one, the resulting Session
// stores its sessionId so subsequent prompts resume the right thread.

import { encryptedFetch } from './crypto'
import { getActiveServer } from './doc-session'

export interface ClaudeCodeStatus {
	installed: boolean
	hasProjectsDir: boolean
	authenticated: boolean
}

export interface ClaudeCodeSessionMeta {
	sessionId: string
	cwd: string
	summary: string
	mtime: number
	size: number
}

export async function getClaudeCodeStatus(): Promise<ClaudeCodeStatus | null> {
	const server = getActiveServer()
	if (!server) return null
	const base = server.url.replace(/\/$/, '')
	try {
		const res = await encryptedFetch(`${base}/claude-code/status`, server.key, {})
		if (res.status !== 200) return null
		const body = JSON.parse(res.plaintext) as Partial<ClaudeCodeStatus>
		return {
			installed: !!body.installed,
			hasProjectsDir: !!body.hasProjectsDir,
			authenticated: !!body.authenticated,
		}
	} catch {
		return null
	}
}

// Imported turn shape — minus the toolEvents detail since the phone
// renders those out of pending state, not committed turns. Server
// returns the full {prompt, reply, createdAt, toolEvents} shape;
// callers decide whether to keep the events.
export interface ClaudeCodeImportedTurn {
	id: string
	prompt: string
	reply: string
	createdAt: number
	toolEvents?: unknown[]
}

export async function fetchClaudeCodeTurns(
	claudeCodeSessionId: string,
): Promise<ClaudeCodeImportedTurn[] | null> {
	const server = getActiveServer()
	if (!server) return null
	const base = server.url.replace(/\/$/, '')
	try {
		const res = await encryptedFetch(
			`${base}/claude-code/turns`,
			server.key,
			{ sessionId: claudeCodeSessionId },
		)
		if (res.status !== 200) return null
		const body = JSON.parse(res.plaintext) as { turns?: unknown }
		if (!Array.isArray(body.turns)) return []
		const out: ClaudeCodeImportedTurn[] = []
		for (const raw of body.turns) {
			if (!raw || typeof raw !== 'object') continue
			const r = raw as Record<string, unknown>
			out.push({
				id: typeof r.id === 'string' ? r.id : `turn-imported-${out.length}`,
				prompt: typeof r.prompt === 'string' ? r.prompt : '',
				reply: typeof r.reply === 'string' ? r.reply : '',
				createdAt: typeof r.createdAt === 'number' ? r.createdAt : Date.now(),
				toolEvents: Array.isArray(r.toolEvents) ? (r.toolEvents as unknown[]) : undefined,
			})
		}
		return out
	} catch {
		return null
	}
}

export async function listClaudeCodeSessions(): Promise<ClaudeCodeSessionMeta[] | null> {
	const server = getActiveServer()
	if (!server) return null
	const base = server.url.replace(/\/$/, '')
	try {
		const res = await encryptedFetch(`${base}/claude-code/sessions`, server.key, {})
		if (res.status !== 200) return null
		const body = JSON.parse(res.plaintext) as { sessions?: unknown }
		if (!Array.isArray(body.sessions)) return []
		const out: ClaudeCodeSessionMeta[] = []
		for (const raw of body.sessions) {
			if (!raw || typeof raw !== 'object') continue
			const r = raw as Record<string, unknown>
			if (typeof r.sessionId !== 'string') continue
			out.push({
				sessionId: r.sessionId,
				cwd: typeof r.cwd === 'string' ? r.cwd : '',
				summary: typeof r.summary === 'string' ? r.summary : '',
				mtime: typeof r.mtime === 'number' ? r.mtime : 0,
				size: typeof r.size === 'number' ? r.size : 0,
			})
		}
		return out
	} catch {
		return null
	}
}
