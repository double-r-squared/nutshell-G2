// Client-side PSK authenticated encryption matching nutshell-server/lib/crypto.js.
//
// Uses WebCrypto (SubtleCrypto) for AES-256-GCM. The API key is SHA-256 hashed
// to derive the 32-byte AES key. The key is never transmitted — authentication
// is implicit in successful decryption.

interface Envelope {
	iv: string
	data: string
}

function toBase64(bytes: Uint8Array): string {
	let s = ''
	for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
	return btoa(s)
}

function fromBase64(b64: string): Uint8Array {
	const s = atob(b64)
	const out = new Uint8Array(s.length)
	for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
	return out
}

async function deriveKey(apiKey: string): Promise<CryptoKey> {
	const keyBytes = new TextEncoder().encode(apiKey)
	const hash = await crypto.subtle.digest('SHA-256', keyBytes)
	return crypto.subtle.importKey('raw', hash, 'AES-GCM', false, [
		'encrypt',
		'decrypt',
	])
}

async function encrypt(plaintext: string, apiKey: string): Promise<Envelope> {
	const key = await deriveKey(apiKey)
	const iv = crypto.getRandomValues(new Uint8Array(12))
	const ct = new Uint8Array(
		await crypto.subtle.encrypt(
			{ name: 'AES-GCM', iv: iv as BufferSource },
			key,
			new TextEncoder().encode(plaintext) as BufferSource,
		),
	)
	return { iv: toBase64(iv), data: toBase64(ct) }
}

async function decrypt(envelope: Envelope, apiKey: string): Promise<string> {
	if (!envelope || typeof envelope.iv !== 'string' || typeof envelope.data !== 'string') {
		throw new Error('Malformed envelope')
	}
	const key = await deriveKey(apiKey)
	const iv = fromBase64(envelope.iv)
	const data = fromBase64(envelope.data)
	const plain = await crypto.subtle.decrypt(
		{ name: 'AES-GCM', iv: iv as BufferSource },
		key,
		data as BufferSource,
	)
	return new TextDecoder().decode(plain)
}

// Convenience helpers for the HTTP / WS transport.

export async function encryptedFetch(
	url: string,
	apiKey: string,
	payload: unknown = {},
	options: { signal?: AbortSignal } = {},
): Promise<{ status: number; plaintext: string }> {
	const envelope = await encrypt(JSON.stringify(payload), apiKey)
	let res: Response
	try {
		res = await fetch(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(envelope),
			signal: options.signal,
		})
	} catch (err) {
		// Browser-level network failure: DNS, mixed-content block, sandbox
		// denial, host unreachable. The default TypeError message is just
		// "Failed to fetch" with no URL — repackage it so the failing
		// endpoint shows up in the Recent errors detail panel.
		const detail = err instanceof Error ? err.message : String(err)
		const wrapped = new Error(`fetch failed for ${url}: ${detail}`)
		;(wrapped as Error & { cause?: unknown }).cause = err
		throw wrapped
	}
	if (res.status === 401) return { status: 401, plaintext: '' }
	if (!res.ok && res.status !== 200) {
		return { status: res.status, plaintext: '' }
	}
	const respEnvelope = (await res.json()) as Envelope
	const plaintext = await decrypt(respEnvelope, apiKey)
	return { status: res.status, plaintext }
}

export async function encryptedFrame(payload: unknown, apiKey: string): Promise<string> {
	const envelope = await encrypt(JSON.stringify(payload), apiKey)
	return JSON.stringify(envelope)
}

export async function decryptFrame(raw: string, apiKey: string): Promise<unknown> {
	const envelope = JSON.parse(raw) as Envelope
	const plain = await decrypt(envelope, apiKey)
	return JSON.parse(plain)
}
