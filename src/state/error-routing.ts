import { errorDetail, friendlyMessage, LocalLlmUnreachableError } from '../client/errors'
import type { IngestErrorTarget } from '../components/IngestStatus'
import { pushServerError } from './server-errors'

// Classify an error caught at a UI surface into the right Settings
// error log + return the IngestStatus error fields ready to spread.
//
// OpenRouter-bound failures already push themselves into the OR log
// from inside `callOpenRouter` — we don't double-push here. Server-
// bound failures (Nutshell server reachable but its LLM/handler
// errored) are pushed to the server log here. Anything else defaults
// to the OR log because most ingest paths terminate at OR.

export function classifyIngestError(err: unknown): {
	message: string
	detail?: { message: string; output?: string }
	target: IngestErrorTarget
} {
	const message = friendlyMessage(err)
	const detail = errorDetail(err) ?? undefined
	if (err instanceof LocalLlmUnreachableError) {
		pushServerError(err)
		return { message, detail, target: 'server' }
	}
	return { message, detail, target: 'openrouter' }
}
