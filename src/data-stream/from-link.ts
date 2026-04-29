import { generateItem, stampItem, type GenerateItemOptions } from '../client/client'
import { JinaError } from '../client/errors'
import { addItem } from '../store'
import { parseMarkdownSections } from './markdown'
import type { Item } from '../types'
import { pickTextMode } from './mode'

const MAX_TEXT_CHARS = 60_000

export interface IngestLinkResult {
	item: Item
	/** True when the LLM call failed and we served the raw Jina text directly
	 *  as a fallback so the user still gets a usable note. The IngestStatus
	 *  surfaces this as a yellow warning instead of a green success. */
	viaJinaFallback: boolean
	/** Set when viaJinaFallback. Carries the underlying LLM error so the
	 *  magnifier popup can show what went wrong. */
	llmError?: unknown
}

export async function ingestLink(
	url: string,
	options?: GenerateItemOptions,
): Promise<IngestLinkResult> {
	const clean = url.trim()
	let parsed: URL
	try {
		parsed = new URL(clean)
	} catch {
		throw new Error('URL is not well-formed')
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw new Error('URL must be http or https')
	}

	const readerUrl = `https://r.jina.ai/${parsed.toString()}`
	const jinaStart = performance.now()
	let res: Response
	try {
		res = await fetch(readerUrl, { headers: { Accept: 'text/plain' } })
	} catch (err) {
		// Browser-level fetch failure (no DNS, mixed-content, sandbox
		// denial, network down). Wrap into a JinaError so the failing
		// URL surfaces in the Recent errors detail. status=0 marks
		// "no HTTP response was ever received."
		throw new JinaError({
			url: parsed.toString(),
			status: 0,
			statusText: 'fetch failed',
			body: err instanceof Error ? err.message : String(err),
		})
	}
	const jinaMs = Math.round(performance.now() - jinaStart)
	if (!res.ok) {
		// Capture the response body (truncated) so the magnifier popup can show
		// whatever Jina returned — useful for paywalled / 451 / 403 pages.
		let body = ''
		try {
			body = await res.text()
			if (body.length > 2_000) body = `${body.slice(0, 2_000)}…`
		} catch {}
		throw new JinaError({
			url: parsed.toString(),
			status: res.status,
			statusText: res.statusText,
			body: body || undefined,
		})
	}

	const text = (await res.text()).trim()
	if (!text) throw new Error('Page returned no readable content')
	console.info(`[ingest] jina ${jinaMs}ms ok (${text.length} chars)`)

	const truncated = text.length > MAX_TEXT_CHARS ? text.slice(0, MAX_TEXT_CHARS) : text
	const mode = pickTextMode(truncated)

	try {
		const item = await generateItem({
			mode,
			messages: [
				{
					role: 'user',
					content: `Structure the following article into sections with original text:\n\n${truncated}`,
				},
			],
			options,
		})
		addItem(item)
		return { item, viaJinaFallback: false }
	} catch (err) {
		// Final fallback — LLM is unreachable or returned malformed output. Build
		// the note straight from the Jina text so the user still gets something
		// usable, and so we can verify Jina extracted the page correctly.
		const detail = err instanceof Error ? err.message : String(err)
		console.warn(`[ingest] llm failed (${detail}) — serving Jina output directly`)
		const fallbackTitle = extractJinaTitle(truncated) ?? parsed.hostname
		const partial = parseMarkdownSections(truncated, fallbackTitle)
		// Use the canonical id format so the server's notesStore.isValidId
		// accepts the upsert. The earlier `jina:<uuid>` form had a colon
		// which the server's regex rejects with 400, leaving the note in
		// memory only. The viaJinaFallback flag below is the source of
		// truth for "this was the fallback path" — no need to encode it
		// in the id.
		const item = stampItem(partial)
		addItem(item)
		return { item, viaJinaFallback: true, llmError: err }
	}
}

// Jina Reader output usually starts with `Title: <page title>` followed by
// `URL Source: …` and a blank line, then the markdown body. Pull the title
// out so the fallback note has a meaningful header. Falls back to the first
// `#` heading, then null.
function extractJinaTitle(text: string): string | null {
	const lines = text.split(/\r?\n/, 20)
	for (const line of lines) {
		const m = line.match(/^Title:\s*(.+)$/i)
		if (m) return m[1].trim()
	}
	for (const line of lines) {
		const m = line.match(/^#\s+(.+?)\s*#*\s*$/)
		if (m) return m[1].trim()
	}
	return null
}
