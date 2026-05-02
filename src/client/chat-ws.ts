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

// Claude Code event payloads streamed from the server during a CC turn.
// onCCSystem fires once at turn-start with the resolved sessionId (the
// SDK assigns this for fresh threads; resumed threads echo back the
// same id we sent in). onCCDone fires once at clean termination,
// onCCError on any failure. The tool-use / tool-result / permission /
// choice events fire as the SDK reports them — order is not
// guaranteed beyond "system first, done last".
export interface CCToolUsePayload {
	toolUseId: string
	toolName: string
	input: unknown
}

export interface CCToolResultPayload {
	toolUseId: string
	result: unknown
}

export interface CCPermissionRequestPayload {
	requestId: string
	toolName: string
	input: unknown
}

export interface CCChoiceRequestPayload {
	requestId: string
	question: string
	options: string[]
}

export type CCPermissionDecision = 'allow' | 'deny' | 'always-allow'

interface ChatKeysCallbacks {
	onToken?: (turnId: string, delta: string) => void
	onDone?: (turnId: string) => void
	onError?: (turnId: string, error: string) => void
	// Claude Code stream callbacks. All keyed by turnId so a single WS
	// can multiplex multiple in-flight CC turns (rare in practice but
	// the wire supports it). All optional — non-CC sessions can leave
	// them undefined.
	onCCSystem?: (turnId: string, claudeCodeSessionId: string) => void
	onCCText?: (turnId: string, delta: string) => void
	onCCToolUse?: (turnId: string, payload: CCToolUsePayload) => void
	onCCToolResult?: (turnId: string, payload: CCToolResultPayload) => void
	onCCPermissionRequest?: (turnId: string, payload: CCPermissionRequestPayload) => void
	onCCChoiceRequest?: (turnId: string, payload: CCChoiceRequestPayload) => void
	onCCDone?: (turnId: string, claudeCodeSessionId: string) => void
}

interface ChatKeysHookState {
	connected: boolean
	displayed: string
	send: (text: string) => void
	sendPrompt: (turnId: string, body: object) => void
	// Kicks off a Claude Code turn. claudeCodeSessionId is the on-disk
	// session UUID to resume (undefined → fresh thread). cwd is
	// optional — server falls back to its own cwd when omitted.
	// appendSystemPrompt is appended to the SDK's built-in system
	// prompt for this turn (used by the phone to constrain output
	// formatting for the HUD without losing tool-use intelligence).
	// model is an optional SDK model id ('claude-opus-4-7', etc.) —
	// when omitted, the server lets the SDK pick its own default.
	sendCCPrompt: (turnId: string, args: {
		prompt: string
		claudeCodeSessionId?: string
		cwd?: string
		appendSystemPrompt?: string
		model?: string
	}) => void
	// User's reply to a cc-permission-request.
	sendPermissionResponse: (requestId: string, decision: CCPermissionDecision) => void
	// User's reply to a cc-choice-request. Empty string is treated as
	// "no choice / cancel" by the server-side prompt_user_choice tool.
	sendChoiceResponse: (requestId: string, choice: string) => void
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
	// Claude Code frame fields. Same wire envelope; type discriminates.
	claudeCodeSessionId?: string
	toolUseId?: string
	toolName?: string
	input?: unknown
	result?: unknown
	requestId?: string
	question?: string
	options?: unknown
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
	const onCCSystemRef = useRef<ChatKeysCallbacks['onCCSystem']>(undefined)
	const onCCTextRef = useRef<ChatKeysCallbacks['onCCText']>(undefined)
	const onCCToolUseRef = useRef<ChatKeysCallbacks['onCCToolUse']>(undefined)
	const onCCToolResultRef = useRef<ChatKeysCallbacks['onCCToolResult']>(undefined)
	const onCCPermissionRef = useRef<ChatKeysCallbacks['onCCPermissionRequest']>(undefined)
	const onCCChoiceRef = useRef<ChatKeysCallbacks['onCCChoiceRequest']>(undefined)
	const onCCDoneRef = useRef<ChatKeysCallbacks['onCCDone']>(undefined)
	useEffect(() => {
		onTokenRef.current = callbacks?.onToken
		onDoneRef.current = callbacks?.onDone
		onErrorRef.current = callbacks?.onError
		onCCSystemRef.current = callbacks?.onCCSystem
		onCCTextRef.current = callbacks?.onCCText
		onCCToolUseRef.current = callbacks?.onCCToolUse
		onCCToolResultRef.current = callbacks?.onCCToolResult
		onCCPermissionRef.current = callbacks?.onCCPermissionRequest
		onCCChoiceRef.current = callbacks?.onCCChoiceRequest
		onCCDoneRef.current = callbacks?.onCCDone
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

				// ── Claude Code stream frames ────────────────────────────
				if (frame.sessionId === sessionId && typeof frame.turnId === 'string') {
					const turnId = frame.turnId
					if (frame.type === 'cc-system') {
						onCCSystemRef.current?.(
							turnId,
							typeof frame.claudeCodeSessionId === 'string' ? frame.claudeCodeSessionId : '',
						)
						return
					}
					if (frame.type === 'cc-text' && typeof frame.delta === 'string') {
						onCCTextRef.current?.(turnId, frame.delta)
						return
					}
					if (
						frame.type === 'cc-tool-use' &&
						typeof frame.toolUseId === 'string' &&
						typeof frame.toolName === 'string'
					) {
						onCCToolUseRef.current?.(turnId, {
							toolUseId: frame.toolUseId,
							toolName: frame.toolName,
							input: frame.input,
						})
						return
					}
					if (
						frame.type === 'cc-tool-result' &&
						typeof frame.toolUseId === 'string'
					) {
						onCCToolResultRef.current?.(turnId, {
							toolUseId: frame.toolUseId,
							result: frame.result,
						})
						return
					}
					if (
						frame.type === 'cc-permission-request' &&
						typeof frame.requestId === 'string' &&
						typeof frame.toolName === 'string'
					) {
						onCCPermissionRef.current?.(turnId, {
							requestId: frame.requestId,
							toolName: frame.toolName,
							input: frame.input,
						})
						return
					}
					if (
						frame.type === 'cc-choice-request' &&
						typeof frame.requestId === 'string' &&
						typeof frame.question === 'string'
					) {
						const opts = Array.isArray(frame.options)
							? frame.options.filter((o): o is string => typeof o === 'string')
							: []
						onCCChoiceRef.current?.(turnId, {
							requestId: frame.requestId,
							question: frame.question,
							options: opts,
						})
						return
					}
					if (frame.type === 'cc-done') {
						onCCDoneRef.current?.(
							turnId,
							typeof frame.claudeCodeSessionId === 'string' ? frame.claudeCodeSessionId : '',
						)
						return
					}
					if (frame.type === 'cc-error') {
						onErrorRef.current?.(
							turnId,
							typeof frame.error === 'string' ? frame.error : 'claude code error',
						)
						return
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

	const sendCCPrompt = (
		turnId: string,
		args: {
			prompt: string
			claudeCodeSessionId?: string
			cwd?: string
			appendSystemPrompt?: string
			model?: string
		},
	) => {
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
		const frame: Record<string, unknown> = {
			type: 'prompt-claude-code',
			sessionId,
			turnId,
			prompt: args.prompt,
		}
		if (args.claudeCodeSessionId) frame.claudeCodeSessionId = args.claudeCodeSessionId
		if (args.cwd) frame.cwd = args.cwd
		if (args.appendSystemPrompt) frame.appendSystemPrompt = args.appendSystemPrompt
		if (args.model) frame.model = args.model
		void encryptedFrame(frame, server.key)
			.then((wire) => {
				try { ws.send(wire) } catch (err) {
					onErrorRef.current?.(turnId, `WS send failed: ${err}`)
				}
			})
			.catch((err) => {
				onErrorRef.current?.(turnId, `Encrypt failed: ${err}`)
			})
	}

	// Permission and choice responses are fire-and-forget — the server
	// resolves the matching pending Promise on the SDK side and the
	// next CC stream event reflects the decision. No turnId in the
	// frame: the server keys solely by requestId.
	const sendPermissionResponse = (requestId: string, decision: CCPermissionDecision) => {
		const ws = wsRef.current
		if (!ws || ws.readyState !== WebSocket.OPEN) return
		const server = getActiveServer()
		if (!server) return
		void encryptedFrame(
			{ type: 'cc-permission-response', requestId, decision },
			server.key,
		)
			.then((wire) => { try { ws.send(wire) } catch {} })
			.catch(() => {})
	}

	const sendChoiceResponse = (requestId: string, choice: string) => {
		const ws = wsRef.current
		if (!ws || ws.readyState !== WebSocket.OPEN) return
		const server = getActiveServer()
		if (!server) return
		void encryptedFrame(
			{ type: 'cc-choice-response', requestId, choice },
			server.key,
		)
			.then((wire) => { try { ws.send(wire) } catch {} })
			.catch(() => {})
	}

	return {
		connected,
		displayed,
		send,
		sendPrompt,
		sendCCPrompt,
		sendPermissionResponse,
		sendChoiceResponse,
	}
}
