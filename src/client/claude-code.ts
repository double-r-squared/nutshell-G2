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
import { getItem, setItem } from '../persistence'

// Supported model ids the picker exposes. Pulled from the model-id
// constants the SDK accepts on options.model. 'auto' is the implicit
// default — when no per-session override and no global default are
// set, the SDK picks (currently Sonnet at the time of writing).
// Update this list when Anthropic ships new models.
export interface ClaudeCodeModelChoice {
	id: string
	label: string
	hint: string
}

export const CLAUDE_CODE_MODELS: ClaudeCodeModelChoice[] = [
	{ id: 'claude-opus-4-7', label: 'Opus 4.7', hint: 'Smartest, slowest, most expensive' },
	{ id: 'claude-sonnet-4-6', label: 'Sonnet 4.6', hint: 'Balanced default for most work' },
	{ id: 'claude-haiku-4-5-20251001', label: 'Haiku 4.5', hint: 'Fast and cheap, less capable' },
]

// Short user-facing label for a model id (or empty when unrecognised).
// Used by the session-card chip and Settings card to show "Sonnet 4.6"
// instead of the full model id.
export function shortModelLabel(modelId: string | undefined): string {
	if (!modelId) return ''
	const found = CLAUDE_CODE_MODELS.find((m) => m.id === modelId)
	return found ? found.label : modelId
}

// Global default model preference. Per-session model overrides this;
// undefined here means "let the SDK pick" (no model option sent). Lives
// in bridge persistence so it survives a webview repackage.
const DEFAULT_MODEL_KEY = 'nutshell:cc:default-model'

export function getDefaultClaudeCodeModel(): string | undefined {
	const raw = getItem(DEFAULT_MODEL_KEY)
	if (!raw) return undefined
	return raw
}

export function setDefaultClaudeCodeModel(value: string | undefined): void {
	if (!value) {
		setItem(DEFAULT_MODEL_KEY, '')
		return
	}
	setItem(DEFAULT_MODEL_KEY, value)
}

// Server-side reconnect window — how long the server holds an in-flight
// chat-prompt buffer after a WS drops, so the phone can re-attach and
// resume the live stream where it left off. After this window the
// server-side buffer is dropped (the JSONL still has the completed
// turn — the chat detail's polling layer picks it up on next visit).
//
// Stored locally; phone passes the configured value in the
// prompt-claude-code frame so the server applies it per-turn.
//
// Default 5 minutes. Range 1–30. Anything outside is clamped on read.
const ORPHAN_TTL_KEY = 'nutshell:cc:orphan-ttl-minutes'
export const ORPHAN_TTL_MIN = 1
export const ORPHAN_TTL_MAX = 30
export const ORPHAN_TTL_DEFAULT = 5

export function getCCOrphanTtlMinutes(): number {
	const raw = getItem(ORPHAN_TTL_KEY)
	if (!raw) return ORPHAN_TTL_DEFAULT
	const n = Number.parseInt(raw, 10)
	if (!Number.isFinite(n)) return ORPHAN_TTL_DEFAULT
	return Math.min(Math.max(n, ORPHAN_TTL_MIN), ORPHAN_TTL_MAX)
}

export function setCCOrphanTtlMinutes(value: number): void {
	const clamped = Math.min(Math.max(Math.floor(value), ORPHAN_TTL_MIN), ORPHAN_TTL_MAX)
	setItem(ORPHAN_TTL_KEY, String(clamped))
}

// Convenience for the chat send path — picks the per-session model
// when set, otherwise the global default, otherwise undefined (SDK
// default). Caller shouldn't fall back further; the SDK has its own
// default and we don't want to second-guess it.
export function resolveCCModel(sessionModel: string | undefined): string | undefined {
	return sessionModel || getDefaultClaudeCodeModel() || undefined
}

export interface ClaudeCodeStatus {
	installed: boolean
	hasProjectsDir: boolean
	authenticated: boolean
	// Path to the `claude` CLI the SDK will drive, or null if neither
	// NUTSHELL_CLAUDE_PATH override nor `which claude` resolved one.
	// Server side returns this on /claude-code/status (added in 0.11.1)
	// for diagnostic display in Settings.
	claudePath: string | null
	// Installed @anthropic-ai/claude-agent-sdk version, read from the
	// SDK's package.json. Server returns null if it can't read it.
	// Phone displays this as a vX.Y.Z badge next to the Claude Code
	// card title (mirrors the server-version badge pattern).
	sdkVersion: string | null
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
			claudePath: typeof body.claudePath === 'string' ? body.claudePath : null,
			sdkVersion: typeof body.sdkVersion === 'string' ? body.sdkVersion : null,
		}
	} catch {
		return null
	}
}

// POST /admin/sdk-update — runs npm install @anthropic-ai/claude-agent-sdk@latest
// on the server, then triggers a hot-restart so the new SDK loads.
// Returns {ok, before, after, restarted, error?}. The phone's "Update SDK"
// button in the Claude Code Settings card hits this; the WS will briefly
// disconnect during the restart and reconnect automatically.
export interface SdkUpdateResult {
	ok: boolean
	before: string | null
	after: string | null
	restarted: boolean
	error?: string
}

export async function updateClaudeSdk(): Promise<SdkUpdateResult> {
	const server = getActiveServer()
	if (!server) {
		return { ok: false, before: null, after: null, restarted: false, error: 'No server connected' }
	}
	const base = server.url.replace(/\/$/, '')
	try {
		const res = await encryptedFetch(`${base}/admin/sdk-update`, server.key, {})
		if (res.status === 401) {
			return { ok: false, before: null, after: null, restarted: false, error: 'Server rejected key (401)' }
		}
		if (res.status !== 200) {
			return { ok: false, before: null, after: null, restarted: false, error: `Server returned ${res.status}` }
		}
		const body = JSON.parse(res.plaintext) as Partial<SdkUpdateResult>
		return {
			ok: !!body.ok,
			before: typeof body.before === 'string' ? body.before : null,
			after: typeof body.after === 'string' ? body.after : null,
			restarted: !!body.restarted,
			error: typeof body.error === 'string' ? body.error : undefined,
		}
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err)
		return { ok: false, before: null, after: null, restarted: false, error: message }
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

// Token / cost totals returned by the server's /claude-code/usage
// endpoint — sums every assistant turn whose timestamp falls inside
// the rolling 5-hour and 7-day windows. Phone divides spent_usd by
// the active plan limit to derive the % filling each progress bar
// on the Usage page.
export interface ClaudeUsageBucket {
	spent_usd: number
	tokens_in: number
	tokens_out: number
	messages: number
}
export interface ClaudeUsage {
	session: ClaudeUsageBucket
	week: ClaudeUsageBucket
	generatedAt: number
	sessionStart: number
	weekStart: number
}

export async function getClaudeUsage(): Promise<ClaudeUsage | null> {
	const server = getActiveServer()
	if (!server) return null
	const base = server.url.replace(/\/$/, '')
	try {
		const res = await encryptedFetch(`${base}/claude-code/usage`, server.key, {})
		if (res.status !== 200) return null
		const body = JSON.parse(res.plaintext) as Partial<ClaudeUsage>
		if (!body || !body.session || !body.week) return null
		return {
			session: {
				spent_usd: Number(body.session.spent_usd) || 0,
				tokens_in: Number(body.session.tokens_in) || 0,
				tokens_out: Number(body.session.tokens_out) || 0,
				messages: Number(body.session.messages) || 0,
			},
			week: {
				spent_usd: Number(body.week.spent_usd) || 0,
				tokens_in: Number(body.week.tokens_in) || 0,
				tokens_out: Number(body.week.tokens_out) || 0,
				messages: Number(body.week.messages) || 0,
			},
			generatedAt: Number(body.generatedAt) || Date.now(),
			sessionStart: Number(body.sessionStart) || 0,
			weekStart: Number(body.weekStart) || 0,
		}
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
