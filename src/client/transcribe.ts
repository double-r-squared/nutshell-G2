// Phone-side STT hook + WS provider for the server-hosted
// faster-whisper daemon that ships in nutshell-server 0.12.x.
//
// Why our own hook instead of the toolkit's useSTT:
//
// even-toolkit ships STTEngine + three providers (soniox, whisper-api,
// deepgram), but createProvider() is a closed switch — there's no
// registration hook for a custom provider. Reusing the engine would
// require monkey-patching, which is fragile. Instead we use the
// toolkit's GlassBridgeSource (audio capture) directly and own the
// WebSocket lifecycle here. The hook's public shape mimics the
// toolkit's useSTT so swapping in the engine later is a small
// refactor if we want to.
//
// Wire (mirrors lib/transcribe.js + scripts/transcribe-daemon.py
// on the server):
//
//   phone → server (encrypted WS frames):
//     hello                              — auth
//     audio   {sessionId, pcm:base64,
//              sampleRate, language?,
//              model?}                   — 16-bit signed PCM chunk
//     end     {sessionId}                — pause; daemon does final pass
//     abort   {sessionId}                — cancel; drop buffer
//
//   server → phone:
//     welcome {available}                — once, after auth
//     partial {sessionId, text}          — live, as the daemon emits
//     final   {sessionId, text}          — after end's final pass
//     error   {sessionId, error}

import { useCallback, useEffect, useRef, useState } from 'react'
import { GlassBridgeSource } from 'even-toolkit/stt'
import { float32ToPcm16 } from 'even-toolkit/stt'
import { decryptFrame, encryptedFetch, encryptedFrame } from './crypto'
import { getActiveServer } from './doc-session'

// ── Server feature probe ────────────────────────────────────────────────────
//
// Phone-side mirror of /health.features.transcribe. Used by the
// Voice-to-text Settings card to surface a clear "server is / isn't
// configured for STT" status without needing the user to tail server
// logs. Re-fetched whenever the card opens; result not cached.

export interface TranscribeStatus {
	connected: boolean
	available: boolean
}

export async function getTranscribeStatus(): Promise<TranscribeStatus> {
	const server = getActiveServer()
	if (!server) return { connected: false, available: false }
	const base = server.url.replace(/\/$/, '')
	try {
		const res = await fetch(`${base}/health`, { method: 'GET' })
		if (!res.ok) return { connected: true, available: false }
		const body = await res.json()
		const available = !!(body && body.features && body.features.transcribe)
		return { connected: true, available }
	} catch {
		return { connected: false, available: false }
	}
}

// POST /transcribe/restart — kills the server's faster-whisper daemon
// so the next /transcribe/stream session boots with a fresh model.
// Used by the Voice-to-text Settings card after the user picks a new
// model: persisting the local setting alone won't take effect because
// the running daemon honors its first-session choice for its lifetime.
// Throws on transport / auth / server-side failure so callers can show
// the error inline.
export async function restartTranscribeDaemon(): Promise<{
	killed: boolean
	available: boolean
}> {
	const server = getActiveServer()
	if (!server) throw new Error('No server connected')
	const base = server.url.replace(/\/$/, '')
	const res = await encryptedFetch(`${base}/transcribe/restart`, server.key, {})
	if (res.status === 401) throw new Error('Server rejected key (401)')
	if (res.status !== 200) throw new Error(`Server returned ${res.status}`)
	let body: { ok?: boolean; killed?: boolean; available?: boolean }
	try {
		body = JSON.parse(res.plaintext) as typeof body
	} catch {
		throw new Error('Server returned malformed response')
	}
	if (!body || body.ok !== true) {
		throw new Error('Server rejected restart request')
	}
	return {
		killed: !!body.killed,
		available: !!body.available,
	}
}

export type TranscribeState = 'idle' | 'connecting' | 'listening' | 'paused' | 'error'

export interface TranscribeError {
	code: 'no-server' | 'unsupported' | 'network' | 'auth' | 'unknown'
	message: string
}

export interface UseNutshellSTTConfig {
	/** Whisper model id sent to the server (server picks default if omitted). */
	model?: string
	/** ISO 639-1 language code. null/undefined = auto-detect. */
	language?: string | null
	/** PCM sample rate sent in audio frames. Default 16000. */
	sampleRate?: number
	/** Min audio chunk size to forward (drops silence-only frames). */
	minRmsToSend?: number
}

export interface UseNutshellSTTReturn {
	state: TranscribeState
	/** Most recent partial transcript, accumulated across the session. */
	interimTranscript: string
	/** Final transcript locked in by the last 'end' frame. */
	transcript: string
	error: TranscribeError | null
	/** Open the WS, start recording, ship audio. */
	start: () => Promise<void>
	/** Stop recording, send 'end', wait for final. */
	stop: () => void
	/** Cancel recording, send 'abort', drop the buffer. */
	abort: () => void
	/** Wipe transcript + interim — useful for the 'redo' double-tap path. */
	reset: () => void
}

const DEFAULT_SAMPLE_RATE = 16000

// btoa(String.fromCharCode(...bytes)) overflows the call stack for
// buffers > ~100KB. We chunk into 8KB slices so even multi-second
// recordings encode cleanly. base64 itself is ~33% size overhead;
// the audio rate at 16kHz mono PCM is 32KB/s, so per-frame chunks
// are tiny.
function bytesToBase64(bytes: Uint8Array): string {
	const CHUNK = 8192
	let result = ''
	for (let i = 0; i < bytes.length; i += CHUNK) {
		const slice = bytes.subarray(i, i + CHUNK)
		result += String.fromCharCode.apply(null, Array.from(slice))
	}
	return btoa(result)
}

interface InboundFrame {
	type?: string
	available?: boolean
	sessionId?: string
	text?: string
	error?: string
}

export function useNutshellSTT(config: UseNutshellSTTConfig = {}): UseNutshellSTTReturn {
	const [state, setState] = useState<TranscribeState>('idle')
	const [interimTranscript, setInterim] = useState('')
	const [transcript, setTranscript] = useState('')
	const [error, setError] = useState<TranscribeError | null>(null)

	const wsRef = useRef<WebSocket | null>(null)
	const sessionIdRef = useRef<string>('')
	const sourceRef = useRef<GlassBridgeSource | null>(null)
	const sourceUnsubRef = useRef<(() => void) | null>(null)
	const apiKeyRef = useRef<string>('')
	const sampleRateRef = useRef<number>(config.sampleRate ?? DEFAULT_SAMPLE_RATE)
	const authenticatedRef = useRef<boolean>(false)
	const stoppedRef = useRef<boolean>(false)

	// Refresh sampleRate ref when config changes — start() reads from
	// the ref so live re-renders don't restart capture mid-session.
	useEffect(() => {
		sampleRateRef.current = config.sampleRate ?? DEFAULT_SAMPLE_RATE
	}, [config.sampleRate])

	const cleanup = useCallback(() => {
		if (sourceUnsubRef.current) {
			try { sourceUnsubRef.current() } catch {}
			sourceUnsubRef.current = null
		}
		if (sourceRef.current) {
			try { sourceRef.current.stop() } catch {}
			try { sourceRef.current.dispose() } catch {}
			sourceRef.current = null
		}
		if (wsRef.current) {
			try { wsRef.current.close() } catch {}
			wsRef.current = null
		}
		authenticatedRef.current = false
	}, [])

	const reset = useCallback(() => {
		setInterim('')
		setTranscript('')
		setError(null)
	}, [])

	const sendFrame = useCallback(async (payload: object) => {
		const ws = wsRef.current
		if (!ws || ws.readyState !== WebSocket.OPEN) return
		const apiKey = apiKeyRef.current
		if (!apiKey) return
		try {
			const wire = await encryptedFrame(payload, apiKey)
			ws.send(wire)
		} catch (err) {
			console.warn('[transcribe] encrypt failed', err)
		}
	}, [])

	const start = useCallback(async () => {
		if (state === 'connecting' || state === 'listening') return
		stoppedRef.current = false
		setError(null)
		setInterim('')
		setTranscript('')

		const server = getActiveServer()
		if (!server) {
			setState('error')
			setError({ code: 'no-server', message: 'No active server connected' })
			return
		}
		apiKeyRef.current = server.key

		setState('connecting')
		const sessionId = `phone-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
		sessionIdRef.current = sessionId

		const wsUrl = server.url.replace(/^http/i, 'ws') + '/transcribe/stream'
		let ws: WebSocket
		try {
			ws = new WebSocket(wsUrl)
		} catch (err) {
			setState('error')
			setError({ code: 'network', message: `WebSocket open failed: ${err}` })
			return
		}
		wsRef.current = ws

		ws.onopen = async () => {
			try {
				const hello = await encryptedFrame({ type: 'hello' }, server.key)
				ws.send(hello)
			} catch (err) {
				setState('error')
				setError({ code: 'auth', message: `hello encrypt failed: ${err}` })
				try { ws.close() } catch {}
			}
		}

		ws.onmessage = async (event: MessageEvent) => {
			let frame: InboundFrame
			try {
				frame = (await decryptFrame(event.data as string, server.key)) as InboundFrame
			} catch {
				return
			}
			if (frame.type === 'welcome') {
				if (frame.available === false) {
					setState('error')
					setError({
						code: 'unsupported',
						message: 'Server does not have transcribe configured (pip install faster-whisper on the server)',
					})
					try { ws.close() } catch {}
					return
				}
				authenticatedRef.current = true
				// Now that auth is good, start the audio source and pipe
				// frames through. Doing this AFTER welcome avoids racing
				// audio frames against the hello handshake.
				try {
					const source = new GlassBridgeSource()
					sourceRef.current = source
					sourceUnsubRef.current = source.onAudioData((pcm, sampleRate) => {
						if (stoppedRef.current) return
						if (!authenticatedRef.current) return
						const int16 = float32ToPcm16(pcm)
						const bytes = new Uint8Array(int16.buffer, int16.byteOffset, int16.byteLength)
						const b64 = bytesToBase64(bytes)
						void sendFrame({
							type: 'audio',
							sessionId,
							pcm: b64,
							sampleRate: sampleRate || sampleRateRef.current,
							language: config.language ?? null,
							model: config.model ?? null,
						})
					})
					await source.start()
					setState('listening')
				} catch (err) {
					setState('error')
					setError({ code: 'network', message: `audio source start failed: ${err}` })
				}
				return
			}
			if (frame.sessionId !== sessionId) return
			if (frame.type === 'partial' && typeof frame.text === 'string') {
				setInterim(frame.text)
				return
			}
			if (frame.type === 'final' && typeof frame.text === 'string') {
				setTranscript(frame.text)
				setInterim('')
				setState('idle')
				cleanup()
				return
			}
			if (frame.type === 'error') {
				setState('error')
				setError({
					code: 'unknown',
					message: typeof frame.error === 'string' ? frame.error : 'transcribe error',
				})
				cleanup()
				return
			}
		}

		ws.onerror = () => {
			setState('error')
			setError({ code: 'network', message: 'WebSocket error' })
		}

		ws.onclose = () => {
			// Closure captures the state at start() time which is
			// stale by the time onclose fires; rather than chase the
			// real state through a ref, just settle to idle and let
			// cleanup() handle the audio teardown. The hook's state
			// already moved to idle / error in the message handlers
			// when the daemon emitted final / error.
			setState((prev) => (prev === 'idle' || prev === 'error' ? prev : 'idle'))
			cleanup()
		}
	}, [cleanup, sendFrame, state, config.language, config.model])

	const stop = useCallback(() => {
		if (state !== 'listening') return
		stoppedRef.current = true
		// Stop the audio source first so we don't keep streaming
		// chunks the daemon will discard.
		if (sourceUnsubRef.current) {
			try { sourceUnsubRef.current() } catch {}
			sourceUnsubRef.current = null
		}
		if (sourceRef.current) {
			try { sourceRef.current.stop() } catch {}
		}
		setState('paused')
		void sendFrame({ type: 'end', sessionId: sessionIdRef.current })
	}, [sendFrame, state])

	const abort = useCallback(() => {
		stoppedRef.current = true
		if (state !== 'idle') {
			void sendFrame({ type: 'abort', sessionId: sessionIdRef.current })
		}
		cleanup()
		setState('idle')
		setInterim('')
	}, [cleanup, sendFrame, state])

	// Tear down on unmount — never leave a daemon session orphaned
	// because the chat detail unmounted mid-transcription.
	useEffect(() => {
		return () => {
			stoppedRef.current = true
			cleanup()
		}
	}, [cleanup])

	return {
		state,
		interimTranscript,
		transcript,
		error,
		start,
		stop,
		abort,
		reset,
	}
}
