export class EmptyAudioError extends Error {
	constructor(message = 'Question is empty') {
		super(message)
		this.name = 'EmptyAudioError'
	}
}

export class MissingApiKeyError extends Error {
	constructor(message = 'OpenRouter API key is not set') {
		super(message)
		this.name = 'MissingApiKeyError'
	}
}

export class OpenRouterHttpError extends Error {
	status: number
	detail: string
	constructor(status: number, detail: string) {
		super(`OpenRouter ${status}: ${detail}`)
		this.name = 'OpenRouterHttpError'
		this.status = status
		this.detail = detail
	}
}

export class LlmSchemaError extends Error {
	/** Number of attempts made before giving up. Set when retry-after-schema-fail
	 *  exhausts in the no-OR-fallback path so the surface message can say
	 *  "after N attempts" instead of just "unexpected response". */
	attempts?: number
	/** The raw model output that failed parsing/validation, when we have it.
	 *  Used by the phone UI to expose a "show me what came back" affordance
	 *  on malformed-output errors so the developer can inspect what the LLM
	 *  actually emitted. */
	output?: string
	constructor(
		message = 'LLM output was not valid JSON or failed schema validation',
		opts?: { attempts?: number; output?: string },
	) {
		super(message)
		this.name = 'LlmSchemaError'
		this.attempts = opts?.attempts
		this.output = opts?.output
	}
}

// Raised when the phone has no route to any LLM. Covers: toggle OFF and no
// OpenRouter key set; toggle ON, no capable server connected, and no
// OpenRouter key set.
export class NoLlmAvailableError extends Error {
	constructor(message = 'No LLM available — configure a server or an OpenRouter key') {
		super(message)
		this.name = 'NoLlmAvailableError'
	}
}

// Raised in hard-prefer-local mode when the local LLM call fails and there
// is no OpenRouter key to fall back to.
export class LocalLlmUnreachableError extends Error {
	detail: string
	/** Per-stage durations captured by routeChatCompletion when available
	 *  (ping ms, call ms). Used by the malformed-output debug popup so the
	 *  user can tell whether the call timed out or never connected. */
	timing?: { pingMs?: number; callMs?: number }
	constructor(detail: string, timing?: { pingMs?: number; callMs?: number }) {
		super(`Local LLM unreachable: ${detail}. No OpenRouter fallback configured.`)
		this.name = 'LocalLlmUnreachableError'
		this.detail = detail
		this.timing = timing
	}
}

// Raised when the Jina Reader hop (fetching article text from a URL) fails
// non-200. Carries enough detail for the debug popup to surface the URL,
// status, and any returned body so the user can tell whether the page is
// paywalled, blocked, or just not responding.
export class JinaError extends Error {
	url: string
	status: number
	statusText: string
	body?: string
	constructor(args: { url: string; status: number; statusText: string; body?: string }) {
		super(`Jina ${args.status} ${args.statusText} for ${args.url}`)
		this.name = 'JinaError'
		this.url = args.url
		this.status = args.status
		this.statusText = args.statusText
		this.body = args.body
	}
}

// Map any error into a short, user-facing string. Keeps raw stacks / server JSON
// out of persisted notes and toasts — the raw message still goes to the debug console.
export function friendlyMessage(err: unknown): string {
	if (err instanceof EmptyAudioError) return 'Question is empty'
	if (err instanceof MissingApiKeyError) return 'API key missing'
	if (err instanceof NoLlmAvailableError) return 'No LLM available'
	if (err instanceof LocalLlmUnreachableError) return 'Local LLM unreachable'
	if (err instanceof LlmSchemaError) return 'Malformed output'
	if (err instanceof JinaError) return 'Jina fetch failed'
	if (err instanceof OpenRouterHttpError) {
		if (err.status === 401 || err.status === 403) return 'API key invalid'
		if (err.status === 402) return 'Out of OpenRouter credits'
		if (err.status === 408 || err.status === 504) return 'Request timed out'
		if (err.status === 429) return 'Rate limited, try again'
		if (err.status >= 500) return 'Model service unavailable'
		if (err.status === 400) return 'Model refused the request'
		return 'Request failed'
	}
	if (err instanceof TypeError) return 'Network error'
	if (err instanceof Error) {
		const m = err.message.toLowerCase()
		if (m.includes('failed to fetch') || m.includes('networkerror')) return 'Network error'
		if (m.includes('timeout') || m.includes('timed out')) return 'Request timed out'
	}
	return 'Something went wrong'
}

// Returns the detailed view of an error for the debug popup — full message
// plus any captured payload (raw model output, Jina response body, timing
// breakdown). `null` when there's nothing extra worth showing.
export function errorDetail(err: unknown): { message: string; output?: string } | null {
	if (err instanceof LlmSchemaError) {
		const parts: string[] = []
		if (err.attempts && err.attempts > 1) parts.push(`${err.attempts} attempts`)
		const message = parts.length > 0 ? `${err.message} (${parts.join(', ')})` : err.message
		return { message, output: err.output }
	}
	if (err instanceof LocalLlmUnreachableError) {
		const timing: string[] = []
		if (err.timing?.pingMs != null) timing.push(`ping ${err.timing.pingMs}ms`)
		if (err.timing?.callMs != null) timing.push(`call ${err.timing.callMs}ms`)
		const stages = timing.length > 0 ? `\n\n${timing.join(' · ')}` : ''
		return {
			message: `Local LLM unreachable: ${err.detail}`,
			output: `No OpenRouter fallback configured.${stages}`,
		}
	}
	if (err instanceof JinaError) {
		return {
			message: `Jina ${err.status} ${err.statusText}`,
			output: `URL: ${err.url}${err.body ? `\n\n${err.body}` : ''}`,
		}
	}
	return null
}
