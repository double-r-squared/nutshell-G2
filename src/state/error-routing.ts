import {
	errorDetail,
	friendlyMessage,
	LocalLlmUnreachableError,
	OpenRouterHttpError,
} from '../client/errors'
import type { IngestErrorTarget } from '../components/IngestStatus'
import { pushOpenRouterError } from './openrouter-errors'
import { pushServerError } from './server-errors'

// Classify an error caught at a UI surface into the right Settings
// error log + return the IngestStatus error fields ready to spread.
//
// `callOpenRouter` itself pushes OpenRouterHttpError into the OR log
// from inside the request path — we skip a second push for that one
// to avoid duplicates. Everything else (Jina fetch failures, schema
// validation failures, generic Error / TypeError network blips) is
// explicitly pushed here so the LoadingPopup's "see settings" tap
// always lands on a populated row instead of an empty log.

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
	if (err instanceof OpenRouterHttpError) {
		// already in the OR log via callOpenRouter
		return { message, detail, target: 'openrouter' }
	}
	// Jina, schema-validation, and unclassified errors all funnel into
	// the OR log so the user has a single expandable surface. Routing
	// them elsewhere would just split the diagnostic noise.
	pushOpenRouterError(err)
	return { message, detail, target: 'openrouter' }
}
