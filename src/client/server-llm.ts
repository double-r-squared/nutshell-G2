// Phone-side LLM routing.
//
// Two user-facing toggles (persisted in localStorage), three effective modes:
//
//   USE  HARD  Behavior
//   ───  ────  ────────────────────────────────────────────────────────────
//   OFF  any   Always OpenRouter. No ping, no local-LLM network traffic.
//   ON   OFF   Prefer local. 1.5 s live ping; on ping success → local LLM;
//              on ping failure or local-LLM failure → OpenRouter fallback.
//   ON   ON    Commit to local. No up-front ping. Generous timeout on /llm.
//              On local failure: OpenRouter fallback only if an OpenRouter
//              key is configured; otherwise throw LocalLlmUnreachableError.
//
// The phone's single "connected server" (or the first capable one in the
// multi-server era) is consulted via getLlmCapableServer(). If no server is
// connected or none reports features.llm, the routing decision collapses to
// OpenRouter regardless of the toggles.

import { getItem, setItem } from '../persistence'
import { encryptedFetch } from './crypto'
import { getLlmCapableServer } from './doc-session'
import type { BusyProvider } from '../UI/busy-indicator'
import {
	LocalLlmUnreachableError,
	NoLlmAvailableError,
} from './errors'

const USE_SERVER_KEY = 'nutshell:use-server-llm'
const HARD_PREFER_KEY = 'nutshell:hard-prefer-local'
const RETRY_COUNT_KEY = 'nutshell:local-retry-count'
const OPENROUTER_KEY = 'universal-reader:openrouter-key'

const PING_TIMEOUT_MS = 1_500
const LOCAL_CALL_TIMEOUT_MS = 60_000 // generous — hard-prefer mode waits
const DEFAULT_LOCAL_RETRIES = 2
const MAX_LOCAL_RETRIES = 5

export function getUseServerLlm(): boolean {
	return getItem(USE_SERVER_KEY) === 'true'
}

export function setUseServerLlm(value: boolean): void {
	setItem(USE_SERVER_KEY, String(value))
}

export function getHardPreferLocal(): boolean {
	return getItem(HARD_PREFER_KEY) === 'true'
}

export function setHardPreferLocal(value: boolean): void {
	setItem(HARD_PREFER_KEY, String(value))
}

/** Number of times the local LLM is retried after a malformed-schema response,
 *  ONLY when there is no OpenRouter fallback available. With OR available the
 *  schema-fail path goes straight to OR (no retry). Range 0..5; default 2. */
export function getLocalRetryCount(): number {
	const raw = getItem(RETRY_COUNT_KEY)
	if (raw == null) return DEFAULT_LOCAL_RETRIES
	const n = Number.parseInt(raw, 10)
	if (!Number.isFinite(n) || n < 0) return DEFAULT_LOCAL_RETRIES
	return Math.min(n, MAX_LOCAL_RETRIES)
}

export function setLocalRetryCount(value: number): void {
	const clamped = Math.min(Math.max(0, Math.floor(value)), MAX_LOCAL_RETRIES)
	setItem(RETRY_COUNT_KEY, String(clamped))
}

export function hasOpenRouterKey(): boolean {
	const k = getItem(OPENROUTER_KEY)
	return typeof k === 'string' && k.trim().length > 0
}

// Signature a caller (client.ts) uses to announce which provider an in-flight
// request is actually going to. Lets the glasses in-flight indicator pick the
// right glyph.
type ProviderSignal = (provider: BusyProvider) => void

export interface RouteOptions {
	/**
	 * Hint from the browser extension that the user wants this specific URL
	 * to go through the local LLM. Overrides the phone's hard-prefer default
	 * but respects the `use-server-llm` OFF toggle.
	 */
	preferLocalLlm?: boolean
	/** Called once the provider decision is made, before the call starts. */
	onProviderSelected?: ProviderSignal
}

interface RouteResult {
	/** Raw OpenAI-compatible response body, ready for caller to parse. */
	body: unknown
	provider: BusyProvider
}

// ── Ping the local LLM for a fast liveness check ─────────────────────────────

async function pingLocalLlm(
	server: { url: string; key: string },
	timeoutMs: number,
): Promise<{ ready: boolean; reason?: string; model?: string }> {
	const base = server.url.replace(/\/$/, '')
	try {
		const res = await encryptedFetch(
			`${base}/llm/ping`,
			server.key,
			{},
			{ signal: AbortSignal.timeout(timeoutMs) },
		)
		if (res.status !== 200) {
			try {
				const body = JSON.parse(res.plaintext)
				return { ready: false, reason: body.reason, model: body.model }
			} catch {
				return { ready: false, reason: `status ${res.status}` }
			}
		}
		try {
			const body = JSON.parse(res.plaintext)
			return { ready: !!body.ready, model: body.model }
		} catch {
			return { ready: false, reason: 'bad ping response' }
		}
	} catch (err) {
		const reason =
			err instanceof Error
				? err.name === 'AbortError' || err.name === 'TimeoutError'
					? 'timeout'
					: err.message
				: 'ping failed'
		return { ready: false, reason }
	}
}

async function callLocalLlm(
	server: { url: string; key: string },
	body: Record<string, unknown>,
	timeoutMs: number,
): Promise<unknown> {
	const base = server.url.replace(/\/$/, '')
	const res = await encryptedFetch(`${base}/llm`, server.key, body, {
		signal: AbortSignal.timeout(timeoutMs),
	})
	if (res.status !== 200) {
		const reason = (() => {
			try {
				const parsed = JSON.parse(res.plaintext)
				return parsed?.error?.message ?? `status ${res.status}`
			} catch {
				return `status ${res.status}`
			}
		})()
		throw new Error(reason)
	}
	return JSON.parse(res.plaintext)
}

// Retry the local LLM up to `maxRetries` more times, calling `validate` on
// each response. Returns the first body that validates, or null if none do.
// Used by client.ts ONLY when local schema-failed once and no OR fallback is
// available — see the routing matrix in `docs/nutshell-server/architecture.md`.
const RETRY_DELAY_MS = 300

export async function retryLocalLlm(
	body: Record<string, unknown>,
	opts: {
		validate: (body: unknown) => boolean
		maxRetries: number
		onAttempt?: (attempt: number, total: number) => void
	},
): Promise<{ valid: unknown | null; lastTried: unknown | null }> {
	const server = getLlmCapableServer()
	if (!server) return { valid: null, lastTried: null }
	let lastTried: unknown | null = null
	for (let i = 0; i < opts.maxRetries; i++) {
		opts.onAttempt?.(i + 1, opts.maxRetries)
		try {
			const responseBody = await callLocalLlm(server, body, LOCAL_CALL_TIMEOUT_MS)
			lastTried = responseBody
			if (opts.validate(responseBody)) return { valid: responseBody, lastTried }
		} catch (err) {
			console.warn(`[route] retry ${i + 1} threw: ${err instanceof Error ? err.message : err}`)
		}
		// Short pause so the model has a moment to settle. Doesn't help for
		// genuine bugs but does help when the model was mid-reset.
		if (i < opts.maxRetries - 1) {
			await new Promise((r) => setTimeout(r, RETRY_DELAY_MS))
		}
	}
	return { valid: null, lastTried }
}

// ── Main routing entry point ─────────────────────────────────────────────────

/**
 * Decide where an `OpenAI-compatible chat-completions` body should go, make
 * the call, and return the raw response. Throws on terminal failures. Falls
 * back to OpenRouter silently in the soft-prefer path; only throws
 * `LocalLlmUnreachableError` in the hard-prefer path when no OR key exists.
 *
 * `callOpenRouter` is injected by the caller (client.ts) so this module
 * doesn't have to duplicate OpenRouter-specific headers / endpoint logic.
 */
export async function routeChatCompletion(
	body: Record<string, unknown>,
	callOpenRouter: () => Promise<unknown>,
	opts: RouteOptions = {},
): Promise<RouteResult> {
	const toggleOn = getUseServerLlm()
	const hardPrefer = getHardPreferLocal() || opts.preferLocalLlm === true
	const orAvailable = hasOpenRouterKey()

	// Toggle OFF → always OpenRouter, no ping.
	if (!toggleOn) {
		if (!orAvailable) throw new NoLlmAvailableError()
		opts.onProviderSelected?.('openrouter')
		return { body: await callOpenRouter(), provider: 'openrouter' }
	}

	// Toggle ON. Is a capable server connected?
	const server = getLlmCapableServer()
	if (!server) {
		if (!orAvailable) throw new NoLlmAvailableError()
		console.info('[route] no server reporting features.llm; → OpenRouter')
		opts.onProviderSelected?.('openrouter')
		return { body: await callOpenRouter(), provider: 'openrouter' }
	}

	// Hard-prefer: commit to local, no up-front ping.
	if (hardPrefer) {
		console.info(`[route] hard-prefer local → calling ${server.name}/llm`)
		opts.onProviderSelected?.('local')
		const callStart = performance.now()
		try {
			const local = await callLocalLlm(server, body, LOCAL_CALL_TIMEOUT_MS)
			const callMs = Math.round(performance.now() - callStart)
			console.info(`[route] call ${callMs}ms ok`)
			return { body: local, provider: 'local' }
		} catch (err) {
			const callMs = Math.round(performance.now() - callStart)
			const detail = err instanceof Error ? err.message : String(err)
			console.warn(`[route] call ${callMs}ms failed (${detail})`)
			if (!orAvailable) throw new LocalLlmUnreachableError(detail, { callMs })
			console.info('[route] falling back to OpenRouter')
			opts.onProviderSelected?.('openrouter')
			return { body: await callOpenRouter(), provider: 'openrouter' }
		}
	}

	// Soft-prefer: 1.5 s live ping first.
	const pingStart = performance.now()
	const ping = await pingLocalLlm(server, PING_TIMEOUT_MS)
	const pingMs = Math.round(performance.now() - pingStart)
	if (!ping.ready) {
		console.info(`[route] ping ${pingMs}ms failed (${ping.reason}); → OpenRouter`)
		if (!orAvailable) {
			throw new LocalLlmUnreachableError(`ping: ${ping.reason ?? 'unknown'}`, {
				pingMs,
			})
		}
		opts.onProviderSelected?.('openrouter')
		return { body: await callOpenRouter(), provider: 'openrouter' }
	}

	console.info(`[route] ping ${pingMs}ms ok (${ping.model}); → local`)
	opts.onProviderSelected?.('local')
	const callStart = performance.now()
	try {
		const local = await callLocalLlm(server, body, LOCAL_CALL_TIMEOUT_MS)
		const callMs = Math.round(performance.now() - callStart)
		console.info(`[route] call ${callMs}ms ok`)
		return { body: local, provider: 'local' }
	} catch (err) {
		const callMs = Math.round(performance.now() - callStart)
		const detail = err instanceof Error ? err.message : String(err)
		console.warn(`[route] call ${callMs}ms failed post-ping (${detail})`)
		if (!orAvailable) throw new LocalLlmUnreachableError(detail, { pingMs, callMs })
		console.info('[route] falling back to OpenRouter')
		opts.onProviderSelected?.('openrouter')
		return { body: await callOpenRouter(), provider: 'openrouter' }
	}
}
