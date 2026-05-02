// Streaming chat dispatcher. Picks Ollama-via-server-WS or
// OpenRouter-via-direct-SSE based on the user's existing routing
// settings (`useServerLlm` + `hasOpenRouterKey`), then fans tokens
// out through a unified onToken/onDone/onError callback shape so
// ChatDetailPane doesn't have to care which path won.
//
// Routing rules (informally):
//
//   useServerLlm = ON   AND server connected         → server WS / Ollama
//   useServerLlm = ON   AND no server connected      → OpenRouter SSE if key, else error
//   useServerLlm = OFF  AND OpenRouter key configured → OpenRouter SSE
//   anything else                                     → onError fired immediately
//
// Mid-stream fallback isn't supported — partial tokens are already
// painting on the glasses; switching providers mid-reply would break
// the visible flow. Once a path is picked we ride it to done or error.

import { getActiveServer, getLlmCapableServer } from './doc-session'
import { getUseServerLlm, hasOpenRouterKey } from './server-llm'
import { getApiKey, getOpenRouterModel } from './client'
import { MissingApiKeyError, OpenRouterHttpError } from './errors'
import { pushOpenRouterError } from '../state/openrouter-errors'
import { getDefaultClaudeCodeModel } from './claude-code'
import type { Session } from '../types'

const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions'

export type ChatProvider = 'local' | 'openrouter'

// Top-level routing: which streaming path does this session use? CC
// sessions follow a separate path (sendCCPrompt + cc-* callbacks)
// because the CC stream surfaces tool-use and permission events that
// don't fit the token-only shape streamPrompt was built around. The
// chat detail pane checks this before calling streamPrompt; if the
// session is CC-flavored it bypasses streamPrompt entirely and drives
// useChatKeys.sendCCPrompt directly.
export function isClaudeCodeSession(
	session: Pick<Session, 'provider'> | null | undefined,
): boolean {
	return session?.provider === 'claude-code'
}

// Pick the model id to display on a session card. Mirrors the
// routing decision in pickProvider() above so the displayed model
// matches what would actually run on the next prompt:
//
//   - CC session: per-session override → global default → undefined
//     (let the SDK pick — no model id to display)
//   - Auto session, useServerLlm + LLM-capable server connected:
//     the Ollama model the server is running (from /health features)
//   - Auto session, OpenRouter fallback: the configured OR model
//
// Returns undefined when no route is available (no server + no OR
// key) — caller renders a neutral "no model" affordance. This is the
// "currently configured" answer per the user spec; it can drift from
// the model that actually ran a past turn (we don't track per-turn
// model). Acceptable for v1 since most local-model use is QA.
export function resolveSessionDisplayModel(
	session: Pick<Session, 'provider' | 'model'> | null | undefined,
): string | undefined {
	if (!session) return undefined
	if (session.provider === 'claude-code') {
		return session.model || getDefaultClaudeCodeModel() || undefined
	}
	if (getUseServerLlm()) {
		const llmServer = getLlmCapableServer()
		if (llmServer && llmServer.model) return llmServer.model
	}
	if (hasOpenRouterKey()) return getOpenRouterModel()
	return undefined
}

export interface StreamPromptOptions {
	sessionId: string
	turnId: string
	body: Record<string, unknown>
	// Returned by useChatKeys — fires the WS prompt frame. Token frames
	// arrive via the hook's onToken/onDone/onError callbacks; the
	// caller wires those through the same onToken/onDone/onError on
	// this options object.
	sendPromptViaWS: (turnId: string, body: object) => void
	onToken: (delta: string) => void
	onDone: () => void
	onError: (error: string) => void
	// Lets callers learn which path was picked so the busy indicator
	// can show the right glyph and the UI can mention "ollama" vs
	// "openrouter" if it wants to.
	onProviderSelected?: (provider: ChatProvider) => void
}

// Returns a canceler. Calling it aborts the OpenRouter fetch (no-op
// for the WS path — server-side cancel isn't wired yet).
export function streamPrompt(opts: StreamPromptOptions): () => void {
	const provider = pickProvider()
	if (provider === 'error-no-route') {
		opts.onError('No LLM configured. Connect a server with Ollama or set an OpenRouter key.')
		return () => {}
	}
	if (provider === 'local') {
		opts.onProviderSelected?.('local')
		opts.sendPromptViaWS(opts.turnId, opts.body)
		return () => {} // server-side cancel is not yet implemented
	}
	opts.onProviderSelected?.('openrouter')
	return startOpenRouterStream(opts)
}

// ── Routing decision ────────────────────────────────────────────────────────

function pickProvider(): ChatProvider | 'error-no-route' {
	const wantServer = getUseServerLlm()
	const haveServer = !!getActiveServer()
	const haveOpenRouter = hasOpenRouterKey()
	if (wantServer && haveServer) return 'local'
	if (haveOpenRouter) return 'openrouter'
	return 'error-no-route'
}

// ── OpenRouter SSE path ─────────────────────────────────────────────────────

function startOpenRouterStream(opts: StreamPromptOptions): () => void {
	const apiKey = getApiKey()
	if (!apiKey) {
		const err = new MissingApiKeyError()
		pushOpenRouterError(err)
		opts.onError(err.message)
		return () => {}
	}
	const ctrl = new AbortController()
	void runOpenRouterStream(opts, apiKey, ctrl.signal).catch((err) => {
		// Aborts arrive here too; suppress them so a manual cancel doesn't
		// surface as a user-visible error.
		if (ctrl.signal.aborted) return
		const message = err instanceof Error ? err.message : String(err)
		opts.onError(message)
	})
	return () => ctrl.abort()
}

async function runOpenRouterStream(
	opts: StreamPromptOptions,
	apiKey: string,
	signal: AbortSignal,
): Promise<void> {
	// Force the OpenRouter body to streaming + the right model.
	const body: Record<string, unknown> = {
		...opts.body,
		stream: true,
		model: opts.body.model || getOpenRouterModel(),
	}

	let res: Response
	try {
		res = await fetch(OPENROUTER_ENDPOINT, {
			method: 'POST',
			headers: {
				Authorization: `Bearer ${apiKey}`,
				'Content-Type': 'application/json',
				'HTTP-Referer': location.origin,
				'X-Title': 'Nutshell',
			},
			body: JSON.stringify(body),
			signal,
		})
	} catch (err) {
		pushOpenRouterError(err)
		throw err
	}

	if (!res.ok) {
		const detail = await res.text().catch(() => '')
		const httpErr = new OpenRouterHttpError(res.status, detail || res.statusText)
		pushOpenRouterError(httpErr)
		throw httpErr
	}

	if (!res.body) {
		throw new Error('OpenRouter returned an empty body for streaming')
	}

	const reader = res.body.getReader()
	const decoder = new TextDecoder('utf-8')
	let buffer = ''

	for (;;) {
		const { value, done } = await reader.read()
		if (done) break
		buffer += decoder.decode(value, { stream: true })
		// SSE events are separated by "\n\n". Each event has one or more
		// "data: ..." lines; we only consume "data: ..." (ignore comments,
		// retry hints, etc.).
		let sep
		while ((sep = buffer.indexOf('\n\n')) !== -1) {
			const event = buffer.slice(0, sep)
			buffer = buffer.slice(sep + 2)
			for (const line of event.split('\n')) {
				const trimmed = line.trim()
				if (!trimmed.startsWith('data:')) continue
				const payload = trimmed.slice(5).trim()
				if (payload === '[DONE]') {
					opts.onDone()
					return
				}
				try {
					const parsed = JSON.parse(payload) as {
						choices?: Array<{ delta?: { content?: unknown } }>
					}
					const delta = parsed.choices?.[0]?.delta?.content
					if (typeof delta === 'string' && delta.length > 0) {
						opts.onToken(delta)
					}
				} catch {
					// Skip malformed events — OpenRouter occasionally sends
					// keepalive comments. Stream continues.
				}
			}
		}
	}
	// Stream ended without [DONE] — treat as done (some providers omit it).
	opts.onDone()
}
