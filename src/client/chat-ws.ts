import { useEffect, useRef, useState } from 'react'
import { decryptFrame, encryptedFrame } from './crypto'
import { getActiveServer } from './doc-session'

// /chat/keys WS connection lifecycle. Phone-side hook for the chat
// detail view's input panel:
//
//   const { connected, displayed, send, sendPrompt } = useChatKeys(sessionId, {
//     onToken, onDone, onError,
//   })
//
// `send(text)` ships a `keystroke` frame; the server echoes back a
// `displayed` frame and the hook surfaces the latest echo as
// `displayed`. `sendPrompt(turnId, body)` ships a `prompt` frame; the
// server replies with a stream of `token` frames terminating in
// `done` (or `error`), routed to the matching callback by turnId.
// Callbacks are stored in refs so they update without resubscribing
// the WS — the hook only re-opens the connection when sessionId
// changes. `connected` is false while the WS is reconnecting or auth
// is pending so the UI can grey out the input.
//
// One WS per chat detail mount — opened on mount, closed on unmount
// or sessionId change. Reconnect uses linear backoff up to 5 s.

interface ChatKeysCallbacks {
	onToken?: (turnId: string, delta: string) => void
	onDone?: (turnId: string) => void
	onError?: (turnId: string, error: string) => void
}

interface ChatKeysHookState {
	connected: boolean
	displayed: string
	send: (text: string) => void
	sendPrompt: (turnId: string, body: object) => void
}

const RECONNECT_BASE_MS = 800
const RECONNECT_MAX_MS = 5_000
const KEYSTROKE_DEBOUNCE_MS = 16

interface InboundFrame {
	type?: string
	sessionId?: string
	turnId?: string
	text?: string
	delta?: string
	error?: string
}

export function useChatKeys(
	sessionId: string,
	callbacks?: ChatKeysCallbacks,
): ChatKeysHookState {
	const [connected, setConnected] = useState(false)
	const [displayed, setDisplayed] = useState('')
	const wsRef = useRef<WebSocket | null>(null)
	const reconnectAttempts = useRef(0)
	const sendDebounceTimer = useRef<number | null>(null)
	const pendingText = useRef<string>('')
	// Stash callbacks in refs so the WS message handler stays stable
	// across renders. Otherwise every re-render of ChatDetailPane would
	// rebuild closures and risk dropping in-flight token frames.
	const onTokenRef = useRef<ChatKeysCallbacks['onToken']>(undefined)
	const onDoneRef = useRef<ChatKeysCallbacks['onDone']>(undefined)
	const onErrorRef = useRef<ChatKeysCallbacks['onError']>(undefined)
	useEffect(() => {
		onTokenRef.current = callbacks?.onToken
		onDoneRef.current = callbacks?.onDone
		onErrorRef.current = callbacks?.onError
	}, [callbacks])

	useEffect(() => {
		let cancelled = false
		let reconnectTimer: number | null = null

		const open = () => {
			if (cancelled) return
			const server = getActiveServer()
			if (!server) {
				// No server connected — chat keystrokes have nowhere to land.
				// Stay disconnected; the hook caller can show a "connect a
				// server" hint if it wants to.
				setConnected(false)
				return
			}
			const wsUrl = server.url.replace(/^http/i, 'ws') + '/chat/keys'
			let ws: WebSocket
			try {
				ws = new WebSocket(wsUrl)
			} catch {
				scheduleReconnect()
				return
			}
			wsRef.current = ws

			ws.onopen = async () => {
				try {
					const hello = await encryptedFrame({ type: 'hello' }, server.key)
					ws.send(hello)
				} catch {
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
					if (!cancelled) {
						setConnected(true)
						reconnectAttempts.current = 0
					}
					return
				}
				if (frame.type === 'displayed' && frame.sessionId === sessionId) {
					if (!cancelled) {
						setDisplayed(typeof frame.text === 'string' ? frame.text : '')
					}
					return
				}
				if (
					frame.type === 'token' &&
					frame.sessionId === sessionId &&
					typeof frame.turnId === 'string' &&
					typeof frame.delta === 'string'
				) {
					onTokenRef.current?.(frame.turnId, frame.delta)
					return
				}
				if (
					frame.type === 'done' &&
					frame.sessionId === sessionId &&
					typeof frame.turnId === 'string'
				) {
					onDoneRef.current?.(frame.turnId)
					return
				}
				if (
					frame.type === 'error' &&
					frame.sessionId === sessionId &&
					typeof frame.turnId === 'string'
				) {
					onErrorRef.current?.(
						frame.turnId,
						typeof frame.error === 'string' ? frame.error : 'unknown error',
					)
					return
				}
			}

			ws.onerror = () => {
				if (cancelled) return
				setConnected(false)
			}

			ws.onclose = () => {
				if (cancelled) return
				setConnected(false)
				wsRef.current = null
				scheduleReconnect()
			}
		}

		const scheduleReconnect = () => {
			if (cancelled) return
			reconnectAttempts.current += 1
			const delay = Math.min(
				RECONNECT_MAX_MS,
				RECONNECT_BASE_MS * reconnectAttempts.current,
			)
			reconnectTimer = window.setTimeout(open, delay)
		}

		open()

		return () => {
			cancelled = true
			if (reconnectTimer != null) window.clearTimeout(reconnectTimer)
			if (sendDebounceTimer.current != null) {
				window.clearTimeout(sendDebounceTimer.current)
			}
			try { wsRef.current?.close() } catch {}
			wsRef.current = null
		}
	}, [sessionId])

	const send = (text: string) => {
		pendingText.current = text
		if (sendDebounceTimer.current != null) {
			window.clearTimeout(sendDebounceTimer.current)
		}
		sendDebounceTimer.current = window.setTimeout(() => {
			sendDebounceTimer.current = null
			const ws = wsRef.current
			if (!ws || ws.readyState !== WebSocket.OPEN) return
			const server = getActiveServer()
			if (!server) return
			void encryptedFrame(
				{ type: 'keystroke', sessionId, text: pendingText.current },
				server.key,
			)
				.then((frame) => {
					try { ws.send(frame) } catch {}
				})
				.catch(() => {})
		}, KEYSTROKE_DEBOUNCE_MS)
	}

	const sendPrompt = (turnId: string, body: object) => {
		const ws = wsRef.current
		if (!ws || ws.readyState !== WebSocket.OPEN) {
			onErrorRef.current?.(turnId, 'WebSocket not connected')
			return
		}
		const server = getActiveServer()
		if (!server) {
			onErrorRef.current?.(turnId, 'No active server')
			return
		}
		void encryptedFrame(
			{ type: 'prompt', sessionId, turnId, body },
			server.key,
		)
			.then((frame) => {
				try { ws.send(frame) } catch (err) {
					onErrorRef.current?.(turnId, `WS send failed: ${err}`)
				}
			})
			.catch((err) => {
				onErrorRef.current?.(turnId, `Encrypt failed: ${err}`)
			})
	}

	return { connected, displayed, send, sendPrompt }
}
