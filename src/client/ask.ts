import questionFormPrompt from './prompts/question-form.txt?raw'
import { getApiKey } from './client'
import {
	EmptyAudioError,
	LlmSchemaError,
	MissingApiKeyError,
	OpenRouterHttpError,
} from './errors'
import { pushOpenRouterError } from '../state/openrouter-errors'

const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions'
const ASK_MODEL = 'openai/gpt-4o-audio-preview'
const TITLE_MODEL = 'openai/gpt-4o-mini'
const SAMPLE_RATE = 16000
const CHANNELS = 1
const BITS_PER_SAMPLE = 16
const TITLE_MAX_CHARS = 28
// 16kHz × 16-bit × 1ch = 32000 B/s. 12 KB ≈ 375 ms — shorter than this is effectively silence.
const MIN_PCM_BYTES = 12_000

const SYSTEM_PROMPT =
	"You answer the user's spoken question about the document below. " +
	'Return a JSON object with two string fields and NOTHING ELSE: ' +
	'"question" (the raw transcribed question, verbatim) and ' +
	'"answer" (a concise reply, 2-4 short sentences, no preamble; ' +
	"if the document doesn't contain the answer, say so plainly). " +
	'No markdown fences, no extra keys.'

interface AskResult {
	question: string
	answer: string
}

export async function askAboutDocument(
	pcm: Uint8Array,
	documentTitle: string,
	documentText: string,
): Promise<AskResult> {
	const apiKey = getApiKey()
	if (!apiKey) throw new MissingApiKeyError()
	if (!pcm || pcm.length < MIN_PCM_BYTES) throw new EmptyAudioError()

	const wav = pcmToWav(pcm, SAMPLE_RATE, CHANNELS, BITS_PER_SAMPLE)
	const audioB64 = base64FromBytes(wav)

	const userText =
		`Document title: ${documentTitle}\n\n` +
		`Document content:\n${documentText}\n\n` +
		'The user just asked a spoken question about this document. ' +
		'Transcribe the question into the "question" field verbatim and ' +
		'reply in the "answer" field.'

	const body = {
		model: ASK_MODEL,
		modalities: ['text'],
		response_format: { type: 'json_object' as const },
		messages: [
			{ role: 'system', content: SYSTEM_PROMPT },
			{
				role: 'user',
				content: [
					{ type: 'text', text: userText },
					{
						type: 'input_audio',
						input_audio: { data: audioB64, format: 'wav' },
					},
				],
			},
		],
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
		})
	} catch (err) {
		// Network failures (offline, TLS, DNS). Push to the visible log
		// so ASK errors surface in the OpenRouter card alongside the
		// summarization-path errors. Both paths share OpenRouter, so they
		// share the diagnostic surface.
		pushOpenRouterError(err)
		throw err
	}

	if (!res.ok) {
		const detail = await res.text().catch(() => '')
		const httpErr = new OpenRouterHttpError(res.status, detail || res.statusText)
		pushOpenRouterError(httpErr)
		throw httpErr
	}

	const payload = await res.json()
	const content: unknown = payload?.choices?.[0]?.message?.content
	if (typeof content !== 'string') {
		throw new LlmSchemaError('Ask response missing message content')
	}
	const parsed = parseJson(content)
	const question =
		typeof parsed?.question === 'string' ? parsed.question.trim() : ''
	const answer =
		typeof parsed?.answer === 'string' ? parsed.answer.trim() : ''
	if (!answer) throw new LlmSchemaError('Ask response missing answer')
	return { question, answer }
}

export async function rewriteQuestionTitle(
	question: string,
	answer: string,
): Promise<string> {
	const apiKey = getApiKey()
	if (!apiKey) throw new MissingApiKeyError()
	const cleanQ = question.trim()
	if (!cleanQ) return 'Question'

	const userText =
		`Question (raw transcript): ${cleanQ}\n\n` +
		(answer.trim() ? `Answer (for disambiguation only): ${answer.trim()}\n\n` : '') +
		'Produce the JSON title object.'

	const body = {
		model: TITLE_MODEL,
		response_format: { type: 'json_object' as const },
		messages: [
			{ role: 'system' as const, content: questionFormPrompt },
			{ role: 'user' as const, content: userText },
		],
	}

	const res = await fetch(OPENROUTER_ENDPOINT, {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${apiKey}`,
			'Content-Type': 'application/json',
			'HTTP-Referer': location.origin,
			'X-Title': 'Nutshell',
		},
		body: JSON.stringify(body),
	})

	if (!res.ok) return fallbackTitle(cleanQ)

	const payload = await res.json().catch(() => null)
	const content: unknown = payload?.choices?.[0]?.message?.content
	if (typeof content !== 'string') return fallbackTitle(cleanQ)
	const parsed = parseJson(content)
	const title =
		typeof parsed?.title === 'string' ? parsed.title.trim() : ''
	if (!title) return fallbackTitle(cleanQ)
	return sanitizeTitle(title) || fallbackTitle(cleanQ)
}

function parseJson(raw: string): Record<string, unknown> | null {
	const trimmed = raw.trim()
	try {
		const obj = JSON.parse(trimmed)
		return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : null
	} catch {}
	const first = trimmed.indexOf('{')
	const last = trimmed.lastIndexOf('}')
	if (first >= 0 && last > first) {
		try {
			const obj = JSON.parse(trimmed.slice(first, last + 1))
			return obj && typeof obj === 'object' ? (obj as Record<string, unknown>) : null
		} catch {}
	}
	return null
}

function sanitizeTitle(raw: string): string {
	const ascii = raw.replace(/[^\x20-\x7E]/g, '').replace(/[?`]/g, '').trim()
	if (!ascii) return ''
	return ascii.length > TITLE_MAX_CHARS
		? ascii.slice(0, TITLE_MAX_CHARS).trim()
		: ascii
}

function fallbackTitle(question: string): string {
	const cleaned = sanitizeTitle(question)
	if (!cleaned) return 'Question'
	return cleaned
}

export function concatPcm(chunks: Uint8Array[]): Uint8Array {
	let total = 0
	for (const c of chunks) total += c.length
	const out = new Uint8Array(total)
	let offset = 0
	for (const c of chunks) {
		out.set(c, offset)
		offset += c.length
	}
	return out
}

// Normalize whatever the bridge hands us (Uint8Array, number[], or base64 string) into Uint8Array.
export function normalizePcmChunk(raw: unknown): Uint8Array | null {
	if (!raw) return null
	if (raw instanceof Uint8Array) return raw
	if (Array.isArray(raw)) return new Uint8Array(raw as number[])
	if (typeof raw === 'string') {
		try {
			const bin = atob(raw)
			const out = new Uint8Array(bin.length)
			for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
			return out
		} catch {
			return null
		}
	}
	return null
}

function pcmToWav(
	pcm: Uint8Array,
	sampleRate: number,
	channels: number,
	bitsPerSample: number,
): Uint8Array {
	const dataSize = pcm.length
	const byteRate = (sampleRate * channels * bitsPerSample) / 8
	const blockAlign = (channels * bitsPerSample) / 8
	const buffer = new ArrayBuffer(44 + dataSize)
	const view = new DataView(buffer)
	writeAscii(view, 0, 'RIFF')
	view.setUint32(4, 36 + dataSize, true)
	writeAscii(view, 8, 'WAVE')
	writeAscii(view, 12, 'fmt ')
	view.setUint32(16, 16, true)
	view.setUint16(20, 1, true)
	view.setUint16(22, channels, true)
	view.setUint32(24, sampleRate, true)
	view.setUint32(28, byteRate, true)
	view.setUint16(32, blockAlign, true)
	view.setUint16(34, bitsPerSample, true)
	writeAscii(view, 36, 'data')
	view.setUint32(40, dataSize, true)
	new Uint8Array(buffer, 44).set(pcm)
	return new Uint8Array(buffer)
}

function writeAscii(view: DataView, offset: number, str: string) {
	for (let i = 0; i < str.length; i += 1) {
		view.setUint8(offset + i, str.charCodeAt(i))
	}
}

function base64FromBytes(bytes: Uint8Array): string {
	let s = ''
	const chunk = 0x8000
	for (let i = 0; i < bytes.length; i += chunk) {
		s += String.fromCharCode.apply(
			null,
			Array.from(bytes.subarray(i, i + chunk)),
		)
	}
	return btoa(s)
}
