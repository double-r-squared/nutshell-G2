import { useEffect, useRef, useState } from 'react'
import { decryptFrame, encryptedFrame } from './crypto'
import { getActiveServer } from './doc-session'

// /chat/keys WS connection lifecycle. Phone-side hook for the chat
// detail view's input panel:
//
//   const { connected, displayed, send } = useChatKeys(sessionId)
//
// `send(text)` ships a `keystroke` frame; the server echoes back
// `displayed` and the hook surfaces the latest echo as `displayed`.
// `connected` is false while the WS is reconnecting or auth is
// pending so the UI can grey out the input.
//
// One WS per chat detail mount — opened on mount, closed on unmount
// or sessionId change. Reconnect uses linear backoff up to 5 s.

interface ChatKeysHookState {
	connected: boolean
	displayed: string
	send: (text: string) => void
}

const RECONNECT_BASE_MS = 800
const RECONNECT_MAX_MS = 5_000
const KEYSTROKE_DEBOUNCE_MS = 16

interface DisplayedFrame {
	type?: string
	sessionId?: string
	text?: string
}

export function useChatKeys(sessionId: string): ChatKeysHookState {
	const [connected, setConnected] = useState(false)
	const [displayed, setDisplayed] = useState('')
	const wsRef = useRef<WebSocket | null>(null)
	const reconnectAttempts = useRef(0)
	const sendDebounceTimer = useRef<number | null>(null)
	const pendingText = useRef<string>('')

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
				let frame: DisplayedFrame
				try {
					frame = (await decryptFrame(event.data as string, server.key)) as DisplayedFrame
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

	return { connected, displayed, send }
}
