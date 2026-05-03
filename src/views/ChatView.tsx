import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
	Button,
	Card,
	ChatToolCall,
	EmptyState,
	Slider,
} from 'even-toolkit/web'
import {
	IcGuideChevronDrillDown,
	IcGuideChevronDrillUp,
} from 'even-toolkit/web/icons/svg-icons'
import {
	IcChevronBack,
	IcEditNew,
	IcEditTrash,
	IcFeatPhoneVoiceInput,
} from 'even-toolkit/web/icons/svg-icons'
import { useAppCtx } from '../state/AppContext'
import {
	DndContext,
	PointerSensor,
	TouchSensor,
	useSensor,
	useSensors,
	type DragEndEvent,
} from '@dnd-kit/core'
import {
	SortableContext,
	useSortable,
	verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import type { CCToolEvent, ChatVerbosity, Session } from '../types'
import {
	appendTurn,
	createSession,
	isDefaultSessionTitle,
	markSessionActive,
	patchSession,
	removeSession,
	renameSession,
	reorderSessions,
	seedTurns,
	syncImportedTurns,
	useSessions,
} from '../state/sessions'
import {
	useChatKeys,
	type CCToolUsePayload,
	type CCToolResultPayload,
	type CCPermissionRequestPayload,
	type CCChoiceRequestPayload,
} from '../client/chat-ws'
import { streamPrompt, isClaudeCodeSession, resolveSessionDisplayModel } from '../client/llm-chat'
import { providerFor } from '../client/model-colors'
import {
	fetchClaudeCodeTurns,
	getClaudeCodeStatus,
	listClaudeCodeSessions,
	resolveCCModel,
	shortModelLabel,
	type ClaudeCodeSessionMeta,
	type ClaudeCodeStatus,
} from '../client/claude-code'
import { useNutshellSTT } from '../client/transcribe'
import { getVadSilenceMs, getWhisperModel } from '../client/transcribe-settings'
import {
	CHAT_INPUT_HEIGHT_DEFAULT,
	CHAT_INPUT_HEIGHT_MAX,
	CHAT_INPUT_HEIGHT_MIN,
	CHARS_DEFAULT,
	CHARS_MAX,
	CHARS_MIN,
	SPLIT_DEFAULT,
	SPLIT_MAX,
	SPLIT_MIN,
	TOPIC_CHARS_DEFAULT,
	TOPIC_CHARS_MAX,
	TOPIC_CHARS_MIN,
	getChatInputHeight,
	getPreviewChars,
	getTopicChars,
	getTopicSplit,
	setChatInputHeight,
	setPreviewChars,
	setTopicChars,
	setTopicSplit,
} from '../client/glasses-layout'
import { sanitize } from '../UI/text-utils'
import { STARTUP_TEXT_BYTES } from '../UI/constants'

// System prompts per verbosity level. All three share the HUD's plain-
// text constraint (no markdown / lists / code fences / smart
// punctuation) — that's what makes the reply renderable on a 999-byte
// container. They differ only in length guidance:
//
//   short  — 1-2 sentence terse replies for quick lookups
//   normal — natural unconstrained replies, only plain-text restricted
//            (closest to talking to Ollama via the CLI). chat-expanded
//            paginates anything that overflows 999 bytes.
//   long   — explicitly thorough, with reasoning + edge cases
//
// The earlier 'normal' was over-constraining things into 600-char
// answers, which made replies feel shallow. The new default lets the
// model breathe; pagination handles the display side.
const CHAT_BASE = [
	'You are a chat assistant rendered on a heads-up display.',
	'Output plain ASCII text only — no markdown, no lists, no code fences,',
	'no smart quotes or em dashes. Don\'t restate the question or preface',
	'your answer. If asked for code, describe it in prose.',
].join(' ')

const VERBOSITY_PROMPTS: Record<ChatVerbosity, string> = {
	short: `${CHAT_BASE} Keep replies to 1-2 sentences. Be terse — answer only what was asked.`,
	normal: `${CHAT_BASE} Respond naturally at whatever length the question warrants; the display paginates long replies, so don't artificially compress.`,
	long: `${CHAT_BASE} Be thorough. Cover reasoning, context, and edge cases. Aim for completeness over brevity.`,
}

// Claude Code system-prompt addendum. Sent as appendSystemPrompt on
// every CC turn so the SDK's default agent-mode prompt stays intact
// (tool use, planning, etc.) while we layer the HUD's plain-text
// constraint on top. Tool calls and their results are unaffected —
// only the model's spoken-to-the-user text needs to be ASCII so the
// 999-byte text container can render it without clipping.
//
// Phrased as a hard override because the SDK's built-in system
// prompt heavily encourages markdown formatting. A polite addendum
// gets diluted; this one names the conflicting defaults explicitly
// and tells the model to ignore them for the *output* surface only.
const CC_HARNESS = [
	'OUTPUT FORMAT OVERRIDE — read this before generating any reply.',
	'',
	'Your text replies to the user are rendered on smart-glasses HUD',
	'(999-byte plain-text container, no markdown renderer).',
	'This OVERRIDES the default formatting guidance: do not use markdown',
	'in your replies even though earlier instructions encouraged it.',
	'',
	'Forbidden in your text replies: # headers, ** bold **, * italic *,',
	'`backticks`, ```code fences```, - bullet lists, 1. numbered lists,',
	'> blockquotes, [links](url), tables, em dashes (—), curly quotes (“ ” ‘ ’).',
	'',
	'Allowed: plain ASCII prose. Newlines for paragraph breaks. Inline code',
	'described in words ("the userId field" not "`userId`").',
	'',
	'This rule applies ONLY to your spoken-to-the-user text. Tool calls',
	'(Read, Edit, Bash, Write, Grep, Glob, etc.) and their inputs are',
	'unaffected — those render in a separate UI layer and need their',
	'normal arguments. Plan freely with tools; just speak plainly.',
	'',
	'Be terse. The display paginates long replies, but brevity is still',
	'better. Don\'t restate the question or preface ("Sure, ", "I\'ll ", etc).',
].join('\n')

// Number of prior turns to carry into the harness as user/assistant
// pairs. Skips turns with empty replies (in-flight or errored) so the
// model doesn't see incomplete context.
const HARNESS_HISTORY_TURNS = 4

// Token-rate ceiling for streaming. Per-session via session.tokenRateMs;
// rate=0 means async mode (full reply on `done`, hero animation in
// the meantime). Slider in KnobsRow caps at 500 ms.
const DEFAULT_TOKEN_RATE_MS = 100
const TOKEN_RATE_MIN_MS = 0
const TOKEN_RATE_MAX_MS = 500

// Char-counter visibility — global pref, controls both the phone
// textarea-corner overlay and the glasses 0/999 container. Toggleable
// from the chat-detail knobs banner. Default on so first-time users
// learn the limit; long-time users can hide once they've internalized it.
const SHOW_COUNTER_KEY = 'nutshell:chat:show-counter'
const showCounterListeners = new Set<() => void>()
function getShowCounter(): boolean {
	const raw = localStorage.getItem(SHOW_COUNTER_KEY)
	if (raw == null) return true
	return raw !== 'false'
}
function setShowCounter(value: boolean): void {
	localStorage.setItem(SHOW_COUNTER_KEY, value ? 'true' : 'false')
	for (const cb of showCounterListeners) cb()
}
// Hook so any component (textarea overlay + KnobsRow toggle) renders
// from the same source of truth and rerenders together when flipped.
function useShowCounter(): boolean {
	const [v, setV] = useState(getShowCounter)
	useEffect(() => {
		const cb = () => setV(getShowCounter())
		showCounterListeners.add(cb)
		return () => { showCounterListeners.delete(cb) }
	}, [])
	return v
}

interface ChatMessage {
	role: 'system' | 'user' | 'assistant'
	content: string
}

// Best-effort one-line preview of a Claude Code tool input. Used in
// the Sprint 2 permission confirm() — the full input may include
// huge file contents (Edit) or long URLs, so we squash to ~120 chars.
// Sprint 3's overlay renders a richer view; this only needs to be
// readable in a native browser confirm dialog.
function formatToolInputSummary(input: unknown): string {
	if (input == null) return ''
	if (typeof input === 'string') return clamp(input, 120)
	if (typeof input !== 'object') return clamp(String(input), 120)
	const obj = input as Record<string, unknown>
	const keys = ['command', 'file_path', 'path', 'url', 'pattern', 'query']
	for (const k of keys) {
		const v = obj[k]
		if (typeof v === 'string' && v.length > 0) return `${k}: ${clamp(v, 120)}`
	}
	try {
		return clamp(JSON.stringify(obj), 120)
	} catch {
		return ''
	}
}

function clamp(s: string, n: number): string {
	return s.length > n ? `${s.slice(0, n - 1)}…` : s
}

// Narrow the unknown[] coming out of fetchClaudeCodeTurns into the
// strict CCToolEvent union. We don't want the client's import API to
// know about the union (keeps the wire layer agnostic), so narrowing
// happens at the seedTurns boundary instead. Records that don't match
// either shape are silently dropped.
function narrowToolEvents(events: unknown[] | undefined): CCToolEvent[] | undefined {
	if (!events || events.length === 0) return undefined
	const out: CCToolEvent[] = []
	for (const ev of events) {
		if (!ev || typeof ev !== 'object') continue
		const r = ev as Record<string, unknown>
		if (r.kind === 'tool-use' && typeof r.toolUseId === 'string' && typeof r.toolName === 'string') {
			out.push({
				kind: 'tool-use',
				toolUseId: r.toolUseId,
				toolName: r.toolName,
				input: r.input,
			})
		} else if (r.kind === 'tool-result' && typeof r.toolUseId === 'string') {
			out.push({
				kind: 'tool-result',
				toolUseId: r.toolUseId,
				result: r.result,
			})
		}
	}
	return out.length > 0 ? out : undefined
}

// Take a freshly-committed prompt and squeeze a session-title-shaped
// string out of it: collapse whitespace, strip leading question marks
// or quote marks so the row doesn't lead with punctuation, cap at the
// session-card width budget, and don't end mid-word when we can avoid
// it. Falls back to 'Session' when the prompt is empty or all
// punctuation (defensive — onCommit guards against empty text but a
// single-emoji prompt could slip through).
const TITLE_MAX_CHARS = 36
function deriveTitleFromPrompt(prompt: string): string {
	const cleaned = prompt
		.replace(/\s+/g, ' ')
		.replace(/^[\s"'?!.,]+/, '')
		.trim()
	if (!cleaned) return 'Session'
	if (cleaned.length <= TITLE_MAX_CHARS) return cleaned
	// Try to break on the last whitespace before the cap so we don't
	// chop a word in half; fall back to a hard slice if the prompt is
	// one long word.
	const slice = cleaned.slice(0, TITLE_MAX_CHARS)
	const lastSpace = slice.lastIndexOf(' ')
	if (lastSpace > TITLE_MAX_CHARS / 2) {
		return `${slice.slice(0, lastSpace)}…`
	}
	return `${slice}…`
}

function buildHarness(session: Session, prompt: string): ChatMessage[] {
	const verbosity: ChatVerbosity = session.verbosity ?? 'normal'
	const messages: ChatMessage[] = [{ role: 'system', content: VERBOSITY_PROMPTS[verbosity] }]
	const recent = session.turns
		.filter((t) => t.reply && t.reply.length > 0)
		.slice(-HARNESS_HISTORY_TURNS)
	for (const turn of recent) {
		messages.push({ role: 'user', content: turn.prompt })
		messages.push({ role: 'assistant', content: turn.reply })
	}
	messages.push({ role: 'user', content: prompt })
	return messages
}

// Top-level Chat view. Internal navigation is one level deep:
//
//   sessions list  <->  chat detail (typing surface on phone)
//
// All chat *display* lives on the glasses — title + prompt history
// + a live input region driven by the WS keystroke echo. The phone's
// chat detail screen exists only to capture typing: a textarea,
// commit + back affordances, plus a small status row.

// ── Sessions list ─────────────────────────────────────────────────────────────
//
// SessionsListPane and ChatDetailPane used to be wrapped by a top-
// level ChatView component that owned the list/detail pane state plus
// the glasses chatLeftHandler / chatSessionPickedHandler unity wires.
// HomeView now owns that orchestration so the sessions list can sit
// inline in the unified home page; this file only exposes the two
// reusable pieces.

export function SessionsListPane({ onOpen }: { onOpen: (id: string) => void }) {
	const sessions = useSessions()
	const [showCCPicker, setShowCCPicker] = useState(false)

	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
		useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
	)

	const onDragEnd = useCallback(
		(event: DragEndEvent) => {
			const { active, over } = event
			if (!over || active.id === over.id) return
			const fromIdx = sessions.findIndex((s) => s.id === active.id)
			const toIdx = sessions.findIndex((s) => s.id === over.id)
			if (fromIdx < 0 || toIdx < 0) return
			reorderSessions(fromIdx, toIdx)
		},
		[sessions],
	)

	const onNew = useCallback(() => {
		const session = createSession()
		onOpen(session.id)
	}, [onOpen])

	// Picker callback — fires once the user picks an on-disk CC session
	// or "Fresh thread". Creates a new Session row tagged with
	// provider:'claude-code' and (for resumed picks) the session UUID
	// so subsequent prompts on this row hit the same on-disk thread.
	const onPickClaudeCode = useCallback(
		(meta: ClaudeCodeSessionMeta | null) => {
			setShowCCPicker(false)
			const title = meta?.summary
				? clamp(meta.summary, 60)
				: 'Claude Code'
			const session = createSession({
				title,
				provider: 'claude-code',
				claudeCodeSessionId: meta?.sessionId,
				claudeCodeCwd: meta?.cwd,
			})
			onOpen(session.id)
		},
		[onOpen],
	)

	const onDelete = useCallback((id: string) => {
		removeSession(id)
	}, [])

	const onPick = useCallback(
		(id: string) => {
			markSessionActive(id)
			onOpen(id)
		},
		[onOpen],
	)

	return (
		<div className="flex flex-col gap-3">
			{/* New-chat actions stretch to fill the row 50/50. The Home
			    page's "Sessions · N" section header sits above this and
			    handles the title/count + collapse — no inner heading
			    needed here. The orange variant creates a Claude Code
			    session, the accent variant creates an auto-routed one. */}
			<div className="flex items-center gap-2">
				<Button
					variant="secondary"
					size="sm"
					onClick={() => setShowCCPicker(true)}
					aria-label="New Claude Code session"
					title="New Claude Code session"
					className="flex-1 bg-[#D97757] text-white hover:bg-[#c46545] hover:text-white"
				>
					<IcEditNew width={16} height={16} className="mr-1" />
					New chat
				</Button>
				<Button variant="highlight" size="sm" onClick={onNew} className="flex-1">
					<IcEditNew width={16} height={16} className="mr-1" />
					New chat
				</Button>
			</div>

			{showCCPicker && (
				<ClaudeCodePicker
					onPick={onPickClaudeCode}
					onCancel={() => setShowCCPicker(false)}
				/>
			)}

			{sessions.length === 0 ? (
				<Card>
					<EmptyState
						icon={<IcEditNew width={28} height={28} />}
						title="No chats yet"
						description="Tap New chat to start a session."
					/>
				</Card>
			) : (
				<DndContext sensors={sensors} onDragEnd={onDragEnd}>
					<SortableContext
						items={sessions.map((s) => s.id)}
						strategy={verticalListSortingStrategy}
					>
						<div className="flex flex-col gap-3">
							{sessions.map((s) => (
								<SortableSessionCard
									key={s.id}
									session={s}
									onOpen={() => onPick(s.id)}
									onDelete={() => onDelete(s.id)}
								/>
							))}
						</div>
					</SortableContext>
				</DndContext>
			)}
		</div>
	)
}

// Modal listing on-disk Claude Code sessions for resume, plus a
// "Fresh thread" option for starting a new CC session. Status badge
// at the top surfaces install / auth state — when CC isn't usable
// the picker still renders so the user gets a clear reason rather
// than the button silently doing nothing. Both fetches go through
// encryptedFetch (claude-code.ts) so the PSK envelope holds.
function ClaudeCodePicker({
	onPick,
	onCancel,
}: {
	onPick: (meta: ClaudeCodeSessionMeta | null) => void
	onCancel: () => void
}) {
	const [status, setStatus] = useState<ClaudeCodeStatus | null | 'loading'>('loading')
	const [list, setList] = useState<ClaudeCodeSessionMeta[] | null | 'loading'>('loading')

	useEffect(() => {
		let cancelled = false
		void (async () => {
			const s = await getClaudeCodeStatus()
			if (!cancelled) setStatus(s)
			const l = await listClaudeCodeSessions()
			if (!cancelled) setList(l)
		})()
		return () => { cancelled = true }
	}, [])

	const usable =
		status && status !== 'loading' && status.installed && status.authenticated

	return (
		<div
			className="fixed inset-0 z-40 bg-black/50 flex items-end sm:items-center justify-center p-3"
			onClick={onCancel}
		>
			<Card
				className="w-full max-w-md max-h-[85vh] overflow-hidden flex flex-col"
				onClick={(e) => e.stopPropagation()}
			>
				<div className="flex items-center justify-between gap-3 px-1 pb-2 border-b border-border">
					<h3 className="text-default-title text-text">Claude Code</h3>
					<button
						type="button"
						onClick={onCancel}
						className="text-[12px] text-text-dim hover:text-text"
						aria-label="Close picker"
					>
						Cancel
					</button>
				</div>

				<div className="px-1 py-2 text-[12px] text-text-dim border-b border-border">
					{status === 'loading' ? (
						<span>Checking server…</span>
					) : !status ? (
						<span className="text-negative">No server connected.</span>
					) : !status.installed ? (
						<span className="text-negative">
							SDK not installed on the server. Run <span className="font-mono">npm i -g @anthropic-ai/claude-code</span> in the server directory.
						</span>
					) : !status.authenticated ? (
						<span className="text-negative">
							No <span className="font-mono">~/.claude/projects</span> directory found. Run <span className="font-mono">claude</span> once on the server to authenticate.
						</span>
					) : (
						<span className="text-positive">Server ready.</span>
					)}
				</div>

				<div className="flex-1 min-h-0 overflow-y-auto py-2">
					<button
						type="button"
						disabled={!usable}
						onClick={() => onPick(null)}
						className={`w-full text-left rounded-[6px] px-3 py-2 mb-2 border ${
							usable
								? 'border-accent text-text hover:bg-surface-light'
								: 'border-border text-text-muted cursor-not-allowed'
						}`}
					>
						<div className="text-[13px]">Fresh thread</div>
						<div className="text-[11px] text-text-dim">
							Start a new Claude Code session.
						</div>
					</button>

					<div className="text-[11px] text-text-dim px-1 pb-1 uppercase tracking-wide">
						Resume an existing session
					</div>

					{list === 'loading' ? (
						<div className="px-1 py-2 text-[12px] text-text-dim">Loading…</div>
					) : !list ? (
						<div className="px-1 py-2 text-[12px] text-negative">
							Could not list sessions.
						</div>
					) : list.length === 0 ? (
						<div className="px-1 py-2 text-[12px] text-text-dim">
							No sessions on disk.
						</div>
					) : (
						<div className="flex flex-col gap-1">
							{list.map((meta) => (
								<button
									key={meta.sessionId}
									type="button"
									disabled={!usable}
									onClick={() => onPick(meta)}
									className={`text-left rounded-[6px] px-3 py-2 transition-colors ${
										usable
											? 'hover:bg-surface-light text-text'
											: 'text-text-muted cursor-not-allowed'
									}`}
								>
									<div className="text-[13px] truncate">
										{meta.summary || '(no summary)'}
									</div>
									<div className="text-[11px] text-text-dim truncate">
										<span className="font-mono">{meta.sessionId.slice(0, 8)}</span>
										{meta.cwd ? ` · ${meta.cwd}` : ''}
										{meta.mtime ? ` · ${formatRelativeTime(meta.mtime)}` : ''}
									</div>
								</button>
							))}
						</div>
					)}
				</div>
			</Card>
		</div>
	)
}

// Compact relative-time string for picker rows ("2h ago", "3d ago").
// Sessions on disk get pruned eventually, but old ones can linger so
// the user has visibility into what's stale at a glance.
function formatRelativeTime(ms: number): string {
	const diff = Math.max(0, Date.now() - ms)
	const sec = Math.floor(diff / 1000)
	if (sec < 60) return 'just now'
	const min = Math.floor(sec / 60)
	if (min < 60) return `${min}m ago`
	const hr = Math.floor(min / 60)
	if (hr < 24) return `${hr}h ago`
	const day = Math.floor(hr / 24)
	if (day < 30) return `${day}d ago`
	const mon = Math.floor(day / 30)
	if (mon < 12) return `${mon}mo ago`
	const yr = Math.floor(day / 365)
	return `${yr}y ago`
}

function SortableSessionCard({
	session,
	onOpen,
	onDelete,
}: {
	session: Session
	onOpen: () => void
	onDelete: () => void
}) {
	// Whole-card drag — matches the notes pattern. PointerSensor's
	// delay:250 / tolerance:8 config keeps tap-to-open snappy: a quick
	// tap fires onOpen, a sustained press starts the drag. The
	// previous handle-only setup put the trash button right next to
	// the grab handle which made trash-vs-drag taps risky on touch.
	const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
		useSortable({ id: session.id })
	const lastTurn = session.turns[session.turns.length - 1]
	const summary = lastTurn?.reply || lastTurn?.prompt || 'No messages yet'
	// Currently-configured model for the session — for CC sessions
	// this is the per-session override or the global default, for
	// auto sessions this is whichever route would currently fire
	// (Ollama / OpenRouter). Drives both the displayed model label
	// and the left-edge stripe color. Drift-tolerant: changes if the
	// user flips routing settings without re-rendering. See
	// resolveSessionDisplayModel for the decision tree.
	const displayModel = resolveSessionDisplayModel(session)
	const isCC = session.provider === 'claude-code'
	// CC sessions always get the Anthropic stripe even when the user
	// hasn't picked a specific model yet — the route is fixed (Claude
	// Code), only the underlying model is unset. Auto sessions only
	// stripe when a current route resolves to a known provider.
	const provider = providerFor(displayModel || (isCC ? 'claude' : undefined))
	const stripeColor = displayModel || isCC ? provider.color : 'transparent'
	// What to show in the inline label next to the title. CC sessions
	// without a picked model fall back to 'Claude' so the row still
	// communicates 'this is the CC route'; auto sessions hide the
	// label when no route resolves.
	const modelLabel = displayModel
		? shortModelLabel(displayModel)
		: isCC
		? 'Claude'
		: ''
	return (
		<Card
			ref={setNodeRef}
			{...attributes}
			{...listeners}
			className="shadow-md cursor-grab active:cursor-grabbing relative overflow-hidden"
			style={{
				transform: CSS.Transform.toString(transform),
				transition,
				opacity: isDragging ? 0.6 : 1,
				touchAction: 'manipulation',
			}}
			onClick={onOpen}
		>
			{/* Left-edge color stripe — provider's brand color, full bleed
			    so it reads as an accent rail rather than a thin line.
			    Replaces the inline petal badge we shipped earlier per the
			    "color-only" provider treatment. */}
			<div
				className="absolute left-0 top-0 bottom-0 w-1"
				style={{ backgroundColor: stripeColor }}
				aria-hidden
			/>
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0 flex-1">
					{modelLabel && (
						<div
							className="text-[10px] font-mono truncate"
							style={{ color: provider.color }}
							title={
								provider.label
									? `${provider.label} · ${displayModel || 'no model selected'}`
									: displayModel || ''
							}
						>
							{modelLabel}
						</div>
					)}
					<h3 className="text-default-title text-text break-words mt-0.5">
						{session.title}
					</h3>
					<p className="text-[13px] text-text-dim tracking-[-0.13px] mt-1 truncate">
						{summary}
					</p>
				</div>
				<button
					type="button"
					onPointerDown={(e) => e.stopPropagation()}
					onClick={(e) => {
						e.stopPropagation()
						onDelete()
					}}
					aria-label="Delete chat"
					className="size-8 inline-flex items-center justify-center rounded-[6px] text-negative hover:bg-negative-alpha transition-colors shrink-0"
				>
					<IcEditTrash width={18} height={18} />
				</button>
			</div>
		</Card>
	)
}

// ── Chat detail ───────────────────────────────────────────────────────────────

export function ChatDetailPane({
	sessionId,
	onBack,
	onNavigate,
}: {
	sessionId: string
	onBack: () => void
	// Optional: home page passes this so the chat detail's forward-
	// chevron in the header can step to the next session in the list
	// without the user bouncing back to home first. Disabled (chevron
	// dimmed) when there's no next session.
	onNavigate?: (nextSessionId: string) => void
}) {
	const { glassesApp } = useAppCtx()
	const sessions = useSessions()
	const session = sessions.find((s) => s.id === sessionId)
	// Heal-on-mount: CC sessions created before claudeCodeCwd was a
	// persisted field have a sessionId but no cwd. Without cwd the
	// SDK looks under the server's cwd for the JSONL, fails to find
	// it, and either starts a fresh session or returns nothing —
	// presenting as "this session is broken, refresh the app." Fetch
	// the server's CC session list once and patch in the matching cwd
	// so subsequent prompts resume cleanly. Quiet failure — if the
	// server can't list sessions we leave the field undefined and the
	// session keeps behaving as it was.
	useEffect(() => {
		if (!session) return
		if (session.provider !== 'claude-code') return
		if (!session.claudeCodeSessionId) return
		if (session.claudeCodeCwd) return
		let cancelled = false
		void (async () => {
			const list = await listClaudeCodeSessions()
			if (cancelled || !list) return
			const match = list.find((s) => s.sessionId === session.claudeCodeSessionId)
			if (match && match.cwd) {
				patchSession(session.id, { claudeCodeCwd: match.cwd })
			}
		})()
		return () => { cancelled = true }
	}, [session])
	const [draftText, setDraftText] = useState('')
	const turnCount = session?.turns.length ?? 0
	// Selected prompt — defaults to the last committed turn so opening
	// a session lands on its most recent prompt. Clamps when turns are
	// added so a fresh commit auto-selects.
	const [selectedIdx, setSelectedIdx] = useState(Math.max(0, turnCount - 1))
	useEffect(() => {
		setSelectedIdx(Math.max(0, turnCount - 1))
	}, [sessionId, turnCount])
	// Pending turn — the prompt-and-streaming-reply that hasn't been
	// committed to session.turns yet. Lives here so the chat-list nav
	// (driven by session.turns) doesn't grow until the stream finishes,
	// avoiding the "ghost topic" the user flagged. The stream container
	// shows pending content during streaming; on done, we appendTurn
	// and pending clears.
	// Tool events captured during a Claude Code turn. Snapshot onto
	// the committed Turn at done so resumed sessions can show the same
	// stream they had during the live run. CCToolEvent now lives in
	// types.ts so the persisted Turn shape and this in-flight pending
	// shape share one definition.
	const [pending, setPending] = useState<{
		turnId: string
		prompt: string
		reply: string
		errored?: boolean
		toolEvents?: CCToolEvent[]
	} | null>(null)
	const pendingRef = useRef(pending)
	useEffect(() => { pendingRef.current = pending }, [pending])
	// Stream callbacks need a stable WS hook subscription; use refs for
	// the ChatDetailPane-local handlers and have useChatKeys read from
	// them so we don't re-open the WS on every render.
	const onTokenCb = useCallback((turnId: string, delta: string) => {
		setPending((p) => (p && p.turnId === turnId ? { ...p, reply: p.reply + delta } : p))
	}, [])
	const onDoneCb = useCallback((turnId: string) => {
		const p = pendingRef.current
		if (!p || p.turnId !== turnId || !session) {
			setPending(null)
			void glassesApp.clearBusy()
			return
		}
		appendTurn(session.id, {
			id: p.turnId,
			prompt: p.prompt,
			reply: p.reply,
			createdAt: Date.now(),
			toolEvents: p.toolEvents && p.toolEvents.length > 0 ? p.toolEvents : undefined,
		})
		setPending(null)
		void glassesApp.clearBusy()
	}, [session, glassesApp])
	const onErrorCb = useCallback((turnId: string, error: string) => {
		const p = pendingRef.current
		if (!p || p.turnId !== turnId || !session) {
			setPending(null)
			void glassesApp.clearBusy()
			return
		}
		// Commit the turn with the error as the reply so it's visible in
		// history. User can still scroll back through prior good turns.
		appendTurn(session.id, {
			id: p.turnId,
			prompt: p.prompt,
			reply: `[error: ${error}]`,
			createdAt: Date.now(),
		})
		setPending(null)
		void glassesApp.clearBusy()
	}, [session, glassesApp])
	// Claude Code callbacks. cc-text deltas feed onTokenCb (same shape
	// as Ollama/OpenRouter tokens — partial reply text). cc-system and
	// cc-done both carry the resolved claudeCodeSessionId; we patch the
	// Session once if the field isn't set yet so subsequent prompts
	// resume the same on-disk thread instead of starting fresh.
	// Permission and choice requests fall back to native browser
	// prompts in Sprint 2 — Sprint 3 swaps in real overlays.
	const onCCSystemCb = useCallback((_turnId: string, claudeCodeSessionId: string) => {
		if (!session) return
		if (claudeCodeSessionId && !session.claudeCodeSessionId) {
			patchSession(session.id, { claudeCodeSessionId })
		}
	}, [session])
	const onCCTextCb = useCallback((turnId: string, delta: string) => {
		onTokenCb(turnId, delta)
	}, [onTokenCb])
	const onCCToolUseCb = useCallback((turnId: string, payload: CCToolUsePayload) => {
		setPending((p) => {
			if (!p || p.turnId !== turnId) return p
			const next: CCToolEvent = {
				kind: 'tool-use',
				toolUseId: payload.toolUseId,
				toolName: payload.toolName,
				input: payload.input,
			}
			return { ...p, toolEvents: [...(p.toolEvents ?? []), next] }
		})
	}, [])
	const onCCToolResultCb = useCallback((turnId: string, payload: CCToolResultPayload) => {
		setPending((p) => {
			if (!p || p.turnId !== turnId) return p
			const next: CCToolEvent = {
				kind: 'tool-result',
				toolUseId: payload.toolUseId,
				result: payload.result,
			}
			return { ...p, toolEvents: [...(p.toolEvents ?? []), next] }
		})
	}, [])
	// Permission and choice overlay state. Stash the request payload
	// when one arrives; the overlay component reads from this and
	// renders. onDecide / onChoose clear the state and ship the
	// response back through useChatKeys. Glasses-side chat-permission
	// / chat-choice screens are pending a Sprint 4 follow-up — wire
	// format is final, only the input surface differs.
	const [pendingPermission, setPendingPermission] = useState<CCPermissionRequestPayload | null>(null)
	const [pendingChoice, setPendingChoice] = useState<CCChoiceRequestPayload | null>(null)
	// Phone overlay + glasses screen render in parallel. Whichever
	// surface commits first wins; the other clears via the
	// leaveChatPermission / leaveChatChoice push.
	const onCCPermissionCb = useCallback((_turnId: string, payload: CCPermissionRequestPayload) => {
		setPendingPermission(payload)
		void glassesApp.enterChatPermission({
			requestId: payload.requestId,
			toolName: payload.toolName,
			input: payload.input,
		})
	}, [glassesApp])
	const onCCChoiceCb = useCallback((_turnId: string, payload: CCChoiceRequestPayload) => {
		// Empty options = nothing for the user to pick. Auto-cancel so
		// the SDK doesn't hang waiting on a malformed choice request.
		if (payload.options.length === 0) {
			sendChoiceResponseRef.current?.(payload.requestId, '')
			return
		}
		setPendingChoice(payload)
		void glassesApp.enterChatChoice({
			requestId: payload.requestId,
			question: payload.question,
			options: payload.options,
		})
	}, [glassesApp])
	// Refs let onCCChoiceCb's auto-cancel above call sendChoiceResponse
	// without re-creating the callback when the function identity
	// changes. Same shape as the existing token / done refs.
	const sendPermissionResponseRef = useRef<((requestId: string, decision: 'allow' | 'deny' | 'always-allow') => void) | null>(null)
	const sendChoiceResponseRef = useRef<((requestId: string, choice: string) => void) | null>(null)
	const onCCDoneCb = useCallback((turnId: string, claudeCodeSessionId: string) => {
		if (session && claudeCodeSessionId && !session.claudeCodeSessionId) {
			patchSession(session.id, { claudeCodeSessionId })
		}
		onDoneCb(turnId)
	}, [session, onDoneCb])

	const {
		connected, displayed, send, sendPrompt,
		sendCCPrompt, sendPermissionResponse, sendChoiceResponse,
	} = useChatKeys(sessionId, {
		onToken: onTokenCb,
		onDone: onDoneCb,
		onError: onErrorCb,
		onCCSystem: onCCSystemCb,
		onCCText: onCCTextCb,
		onCCToolUse: onCCToolUseCb,
		onCCToolResult: onCCToolResultCb,
		onCCPermissionRequest: onCCPermissionCb,
		onCCChoiceRequest: onCCChoiceCb,
		onCCDone: onCCDoneCb,
	})
	useEffect(() => {
		sendPermissionResponseRef.current = sendPermissionResponse
		sendChoiceResponseRef.current = sendChoiceResponse
	}, [sendPermissionResponse, sendChoiceResponse])

	// Glasses → phone CC decision sync. When the user commits a
	// permission or choice on chat-permission / chat-choice, the
	// controller fires the corresponding decision handler. We ship the
	// response over the WS and clear the phone overlay so the two
	// surfaces stay in lockstep without forcing a duplicate tap.
	useEffect(() => {
		glassesApp.setChatPermissionDecisionHandler((requestId, decision) => {
			sendPermissionResponseRef.current?.(requestId, decision)
			setPendingPermission(null)
		})
		glassesApp.setChatChoiceDecisionHandler((requestId, choice) => {
			sendChoiceResponseRef.current?.(requestId, choice)
			setPendingChoice(null)
		})
		return () => {
			glassesApp.setChatPermissionDecisionHandler(null)
			glassesApp.setChatChoiceDecisionHandler(null)
		}
	}, [glassesApp])

	// ── STT (voice-to-text) ─────────────────────────────────────────────
	//
	// Always-mounted hook — useSTT only opens the WS / mic when start()
	// is called, so no resources are spent when the user has STT mode
	// off for this session. interimTranscript flows into draftText
	// while listening so the existing keystroke pipeline pushes live
	// partials to the glasses chat-prompt input region. Final transcript
	// replaces draftText when the daemon emits final.
	const stt = useNutshellSTT({
		model: getWhisperModel(),
		language: null,
		// VAD pause is glasses-side gesture-driven for v1; the toolkit
		// hook doesn't expose VAD config directly. Settings card stores
		// the threshold for batch E (glasses controller wiring).
	})
	const isSttMode = session?.inputMode === 'stt'

	// Stop the STT session if the user backs out while listening. Without
	// this the toolkit hook keeps the WS / mic open and the listening
	// animation stays on screen even after the chat detail unmounts.
	// stt.stop() is idempotent for non-listening states.
	const sttStopRef = useRef(stt.stop)
	sttStopRef.current = stt.stop
	useEffect(() => {
		return () => {
			sttStopRef.current()
		}
	}, [])

	// Glasses input-region hint replaces the blinking cursor when STT
	// mode is on and there's no draft yet. Tells the user what gesture
	// to make instead of staring at a cursor that doesn't apply during
	// dictation. Cleared (returns to cursor) when text mode is on or
	// when actual draft content lands.
	useEffect(() => {
		if (!isSttMode) {
			void glassesApp.setChatPromptHint(null)
			void glassesApp.setChatPromptCursorSuppressed(false)
			return
		}
		// Suppress the cursor while the STT pipeline is active
		// (connecting + listening). The absence of blink IS the
		// "still recording" signal; once we leave listening (single-tap
		// stop → transcript locked in) the cursor returns at the end of
		// the draft so the user sees the standard "ready to send"
		// affordance.
		const sttActive = stt.state === 'listening' || stt.state === 'connecting'
		void glassesApp.setChatPromptCursorSuppressed(sttActive)
		if (draftText) {
			void glassesApp.setChatPromptHint(null)
			return
		}
		if (stt.state === 'listening') {
			void glassesApp.setChatPromptHint('Listening…')
			return
		}
		if (stt.state === 'connecting') {
			void glassesApp.setChatPromptHint('Connecting…')
			return
		}
		void glassesApp.setChatPromptHint('Tap to record')
	}, [glassesApp, isSttMode, draftText, stt.state])

	useEffect(() => {
		if (!isSttMode) return
		if (stt.state === 'listening' && stt.interimTranscript) {
			setDraftText(stt.interimTranscript)
		}
	}, [isSttMode, stt.state, stt.interimTranscript])
	useEffect(() => {
		if (!isSttMode) return
		// Final transcript landed (state moves to 'idle' after the
		// daemon emits final). Replace draft so the user reviews + can
		// commit with Enter / single-tap.
		if (stt.transcript) {
			setDraftText(stt.transcript)
		}
	}, [isSttMode, stt.transcript])

	const onToggleSttRecording = useCallback(() => {
		if (stt.state === 'listening') {
			stt.stop()
			return
		}
		if (stt.state === 'connecting') return
		// Either idle or paused — clear any prior transcript and start
		// fresh. Idempotent: if a previous session left state in error,
		// reset clears it before start().
		stt.reset()
		setDraftText('')
		void stt.start()
	}, [stt])

	// Glasses-side voice gesture wiring. The locked state machine:
	//
	//   empty input + tap            → start recording
	//   recording + tap              → pause (stop) + transcribe
	//   transcript present + tap     → commit (existing onCommit path)
	//   transcript present + 2-tap   → clear & re-record
	//   empty input + 2-tap          → chat-expanded (existing default)
	//
	// Phone owns the state machine; controller dispatches our
	// chatPromptVoiceTap/DoubleTap handlers when the session is in
	// STT mode. Handlers read live state via refs so the closure
	// stays correct even when state changes between gesture fires.
	const draftTextRef = useRef(draftText)
	useEffect(() => { draftTextRef.current = draftText }, [draftText])
	const sttStateRef = useRef(stt.state)
	useEffect(() => { sttStateRef.current = stt.state }, [stt.state])
	useEffect(() => {
		glassesApp.setChatPromptInputMode(isSttMode ? 'stt' : 'text')
	}, [glassesApp, isSttMode])
	useEffect(() => {
		glassesApp.setChatPromptVoiceTapHandler(() => {
			const draft = draftTextRef.current.trim()
			const state = sttStateRef.current
			if (state === 'listening') {
				stt.stop()
				return
			}
			if (state === 'connecting') return
			if (!draft) {
				stt.reset()
				void stt.start()
				return
			}
			// Transcript present — commit (same as text-mode tap).
			commitRef.current()
		})
		glassesApp.setChatPromptVoiceDoubleTapHandler(() => {
			const draft = draftTextRef.current.trim()
			const listening = sttStateRef.current === 'listening'
			if (draft || listening) {
				// Clear, no auto-restart. Covers both states the user
				// might want to discard from:
				//   - Locked-in transcript: text from a finished
				//     dictation that the user wants to throw away
				//     before re-recording.
				//   - Still listening: interim transcript scrolling
				//     into the draft as the user speaks; double-tap
				//     bails out without committing.
				// User stays on chat-prompt and can single-tap to
				// start a fresh recording.
				setDraftText('')
				if (listening) stt.stop()
				stt.reset()
				return
			}
			// Empty + idle + double-tap = chat-expanded (default
			// chat-prompt double-tap behaviour text mode keeps).
			void glassesApp.enterChatExpanded()
		})
		return () => {
			glassesApp.setChatPromptVoiceTapHandler(null)
			glassesApp.setChatPromptVoiceDoubleTapHandler(null)
		}
	}, [glassesApp, stt])

	// VAD silence threshold — read once at hook-mount; re-read when the
	// user changes the slider in Settings doesn't apply mid-session.
	// Documented limitation; live-update is a Sprint 5+ polish item.
	const _vadSilenceMs = useRef(getVadSilenceMs())
	void _vadSilenceMs

	// Sanitized full-length topic strings. The controller truncates per
	// row inside windowedNavText using getTopicChars() at render time,
	// so we must NOT pre-truncate here — otherwise dragging the topic-
	// chars slider above the cap that was active when this memo first
	// ran has no visible effect (the strings have already lost their
	// tails). Sanitize + collapse whitespace only; cap is enforced
	// downstream.
	const topics = useMemo(() => {
		if (!session) return [] as string[]
		return session.turns
			.map((t) => sanitize(t.prompt).replace(/\s+/g, ' ').trim())
			.map((p) => p || '(empty)')
	}, [session])

	const streamText = useMemo(() => {
		// Pending overrides committed selection during streaming so the
		// glasses see the live prompt + tokens building up. Once
		// pending clears (on done/error), the committed turn is shown
		// as a regular topic via session.turns.
		if (pending) {
			const prompt = sanitize(pending.prompt).trim()
			const reply = sanitize(pending.reply).trim()
			if (prompt && reply) return `> ${prompt}\n\n\n${reply}`
			if (prompt) return `> ${prompt}`
			return reply
		}
		if (!session) return ''
		const turn = session.turns[selectedIdx]
		if (!turn) return ''
		const prompt = sanitize(turn.prompt).trim()
		const reply = sanitize(turn.reply ?? '').trim()
		if (prompt && reply) return `> ${prompt}\n\n\n${reply}`
		if (prompt) return `> ${prompt}`
		return reply
	}, [session, selectedIdx, pending])

	// Phone holds the draft; glasses-side single tap on the input
	// region routes here via setChatSendHandler. Stash the latest
	// commit fn in a ref so we don't churn the handler on every
	// keystroke (textarea state changes every key).
	const onCommit = useCallback(() => {
		const text = draftText.trim()
		if (!text || !session) return
		if (pendingRef.current) return  // Already streaming — ignore re-fires.
		const turnId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
		// Stage the prompt as pending — NOT in session.turns yet. Stream
		// will append tokens to pending.reply; on done we commit via
		// appendTurn. The chat-list nav stays unchanged until then so
		// the new topic doesn't appear half-built.
		setPending({ turnId, prompt: text, reply: '' })
		setDraftText('')
		send('')                                 // clear glasses input echo
		// Auto-rename from first prompt. Only fires when the title is
		// still the default ("Session" / "Session(N)") AND this is the
		// first turn — otherwise we'd clobber the user's intent every
		// time they hit a default-named session. Picker-created CC
		// sessions get titled from the on-disk summary, so they
		// usually skip this path.
		if (
			isDefaultSessionTitle(session.title) &&
			session.turns.length === 0
		) {
			renameSession(session.id, deriveTitleFromPrompt(text))
		}
		// Sequential — pushChatExpanded sets state.screen, THEN setBusy's
		// renderCurrent picks it up and rebuilds chat-expanded with the
		// in-flight glyph on top. Doing both as concurrent voids let
		// them race for `this.rendering`; whichever lost dropped its
		// render, so the auto-dismiss landed only ~half the time.
		void (async () => {
			await glassesApp.enterChatExpanded()
			await glassesApp.setBusy('openrouter')
		})()
		if (isClaudeCodeSession(session)) {
			// Claude Code path — bypass streamPrompt (which is built for
			// the Ollama/OpenRouter token shape). Tokens arrive via
			// onCCText (mapped to onTokenCb) and tool/permission/choice
			// events arrive via the cc-* callbacks already wired into
			// useChatKeys above.
			sendCCPrompt(turnId, {
				prompt: text,
				claudeCodeSessionId: session.claudeCodeSessionId,
				cwd: session.claudeCodeCwd,
				appendSystemPrompt: CC_HARNESS,
				model: resolveCCModel(session.model),
			})
			return
		}
		streamPrompt({
			sessionId: session.id,
			turnId,
			body: { messages: buildHarness(session, text) },
			sendPromptViaWS: sendPrompt,
			onToken: (delta) => onTokenCb(turnId, delta),
			onDone: () => onDoneCb(turnId),
			onError: (err) => onErrorCb(turnId, err),
		})
	}, [
		draftText,
		session,
		send,
		sendPrompt,
		sendCCPrompt,
		glassesApp,
		onTokenCb,
		onDoneCb,
		onErrorCb,
	])

	const commitRef = useRef(onCommit)
	useEffect(() => {
		commitRef.current = onCommit
	}, [onCommit])

	useEffect(() => {
		glassesApp.setChatSendHandler(() => commitRef.current())
		return () => glassesApp.setChatSendHandler(null)
	}, [glassesApp])

	useEffect(() => {
		glassesApp.setChatTopicChangeHandler((index) => setSelectedIdx(index))
		return () => glassesApp.setChatTopicChangeHandler(null)
	}, [glassesApp])

	// On-disk turn import for resumed Claude Code sessions. When the
	// user picks an existing CC session from the picker, we create a
	// phone Session with provider:'claude-code' and the SDK
	// claudeCodeSessionId — but turns:[] because the conversation
	// history lives on the server's .jsonl, not on the phone. This
	// effect runs once on first open of such a session, fetches the
	// transcript, and seeds the turns. Subsequent opens skip the
	// fetch (turns.length > 0). Failure is silent — the user just
	// sees an empty pane and can keep prompting; nothing breaks.
	const importedFor = useRef<string | null>(null)
	useEffect(() => {
		if (!session) return
		if (!isClaudeCodeSession(session)) return
		if (!session.claudeCodeSessionId) return
		if (session.turns.length > 0) return
		if (importedFor.current === session.id) return
		importedFor.current = session.id
		void (async () => {
			const imported = await fetchClaudeCodeTurns(session.claudeCodeSessionId!)
			if (!imported || imported.length === 0) return
			seedTurns(session.id, imported.map((t) => ({
				id: t.id,
				prompt: t.prompt,
				reply: t.reply,
				createdAt: t.createdAt,
				toolEvents: narrowToolEvents(t.toolEvents),
			})))
		})()
	}, [session])

	// Cross-device + completed-while-away polling. While the chat detail
	// is open, refetch the on-disk JSONL turns every 30 s and merge any
	// new turns we don't have locally (syncImportedTurns leaves local
	// alone if it's already at-or-ahead of the server's view, so this
	// won't fight with locally-committed turns or in-flight pending
	// state). Polling stops when the screen closes — no background
	// drain.
	useEffect(() => {
		if (!session) return
		if (!isClaudeCodeSession(session)) return
		if (!session.claudeCodeSessionId) return
		const ccSessionId = session.claudeCodeSessionId
		const refetch = async () => {
			const imported = await fetchClaudeCodeTurns(ccSessionId)
			if (!imported) return
			syncImportedTurns(session.id, imported.map((t) => ({
				id: t.id,
				prompt: t.prompt,
				reply: t.reply,
				createdAt: t.createdAt,
				toolEvents: narrowToolEvents(t.toolEvents),
			})))
		}
		// Run once immediately on mount (handles "I came back to a
		// session that had a turn complete while I was away") then
		// every 30 s while the user is on this screen.
		void refetch()
		const interval = window.setInterval(() => void refetch(), 30_000)
		return () => window.clearInterval(interval)
	}, [session?.id, session?.claudeCodeSessionId, session?.provider, session])

	// Hand the glasses the right chat screen on mount + re-seed when
	// session/turn count changes. Empty session → chat-prompt directly
	// (no topics to pick yet). Populated session → chat-list.
	useEffect(() => {
		if (!session) return
		if (topics.length === 0) {
			void glassesApp.enterChatPrompt({
				title: session.title,
				topics: [],
				selectedIndex: 0,
				streamText: '',
			})
		} else {
			void glassesApp.enterChatList({
				title: session.title,
				topics,
				selectedIndex: selectedIdx,
				streamText,
			})
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [sessionId, turnCount])

	// Reseed topic + stream state on the glasses when selection changes
	// without bouncing through enterChatList (which would also reset
	// page index and screen). During pending streaming this is gated:
	// see the next effect (token-rate-throttled stream upgrade) and
	// the async-hero effect after it. Here we only care about
	// committed selection changes (pending=null) so the chat-list
	// nav and chat-prompt stream both pick up the new selected turn.
	useEffect(() => {
		if (!session || topics.length === 0) return
		if (pending) return
		void glassesApp.setChatTopics({ topics, selectedIndex: selectedIdx, streamText })
	}, [glassesApp, topics, selectedIdx, streamText, session, pending])

	// Throttled live-stream push during pending. Each token mutates
	// streamText (via pending.reply); we coalesce those into at most
	// one glasses upgrade per `tokenRateMs`. Rate=0 means async mode
	// — phone buffers the tokens silently, the next effect runs the
	// thinking hero animation in the meantime, and the full reply
	// lands in one shot when pending clears (commit-on-done).
	const lastPushAt = useRef(0)
	const pushTimer = useRef<number | null>(null)
	useEffect(() => {
		if (!session || !pending) {
			if (pushTimer.current != null) {
				window.clearTimeout(pushTimer.current)
				pushTimer.current = null
			}
			return
		}
		const rate = session.tokenRateMs ?? DEFAULT_TOKEN_RATE_MS
		if (rate <= 0) return  // async mode — hero effect handles visuals
		const push = () => {
			lastPushAt.current = Date.now()
			pushTimer.current = null
			void glassesApp.setChatStreamLive(streamText)
		}
		const elapsed = Date.now() - lastPushAt.current
		if (elapsed >= rate) {
			push()
		} else {
			if (pushTimer.current != null) window.clearTimeout(pushTimer.current)
			pushTimer.current = window.setTimeout(push, rate - elapsed)
		}
		return () => {
			if (pushTimer.current != null) {
				window.clearTimeout(pushTimer.current)
				pushTimer.current = null
			}
		}
	}, [glassesApp, streamText, pending, session])

	// Async-mode hero: thinking… animation runs while pending and
	// rate=0. Stops on done (pending → null) or on rate change.
	useEffect(() => {
		if (!session) {
			glassesApp.stopChatHero()
			return
		}
		const rate = session.tokenRateMs ?? DEFAULT_TOKEN_RATE_MS
		if (pending && rate <= 0) {
			glassesApp.startChatHero()
		} else {
			glassesApp.stopChatHero()
		}
		return () => glassesApp.stopChatHero()
	}, [glassesApp, pending, session])

	// Glasses input region tracks the local draft directly — NOT the
	// server's echoed `displayed` value. The previous wiring made
	// every keystroke wait a WS round-trip before reaching the
	// glasses (type → debounce 16 ms → encrypt → server → decrypt
	// → echo back → setDisplayed → updateChatInput → BLE). Over a
	// laggy link that's 100–500 ms of dead air per character. Phone
	// is the source of truth for what the user just typed; the
	// server-side echo is only used for the status row's "echo: …"
	// readout (a connectivity check), not for driving the glasses.
	useEffect(() => {
		void glassesApp.updateChatInput(draftText)
	}, [draftText, glassesApp])

	if (!session) {
		return (
			<div className="flex flex-col gap-3 p-4">
				<Card>
					<EmptyState
						icon={<IcEditNew width={28} height={28} />}
						title="Chat not found"
						description="This session was removed. Go back to pick another."
					/>
				</Card>
			</div>
		)
	}

	const charCount = draftText.length
	const charLimit = STARTUP_TEXT_BYTES
	const overLimit = charCount > charLimit
	// Counter visibility — read once per render. Toggleable from the
	// knobs banner; useShowCounter rerenders when the knob flips.
	const showCounter = useShowCounter()
	// Mirror the toggle to the glasses so its 0/999 container hides
	// when the phone-side overlay does.
	useEffect(() => {
		glassesApp.setChatCounterEnabled(showCounter)
	}, [glassesApp, showCounter])

	// Adjacent-chat navigation. Forward chevron in the header steps to
	// the next session in the list — same order useSessions() returns,
	// matches the home-page Sessions section. Disabled at end-of-list
	// (no next), and hidden entirely when the parent didn't pass
	// onNavigate (e.g., a future caller that doesn't want this).
	const currentIdx = sessions.findIndex((s) => s.id === sessionId)
	const nextSession =
		currentIdx >= 0 && currentIdx < sessions.length - 1
			? sessions[currentIdx + 1]
			: undefined
	const canNavigate = !!onNavigate && !!nextSession
	return (
		<div className="flex flex-col h-full">
			<div className="flex items-center gap-2 px-3 py-2 border-b border-border">
				<button
					type="button"
					onClick={onBack}
					aria-label="Back to sessions"
					className="size-8 inline-flex items-center justify-center rounded-[6px] hover:bg-surface-light transition-colors"
				>
					<IcChevronBack width={18} height={18} />
				</button>
				<EditableTitle
					title={session.title}
					onCommit={(next) => renameSession(session.id, next)}
				/>
				{onNavigate && (
					<button
						type="button"
						onClick={() => {
							if (nextSession) onNavigate(nextSession.id)
						}}
						disabled={!canNavigate}
						aria-label={
							nextSession
								? `Next chat: ${nextSession.title}`
								: 'No next chat'
						}
						title={
							nextSession
								? `Next: ${nextSession.title}`
								: 'No next chat'
						}
						className={`size-8 inline-flex items-center justify-center rounded-[6px] transition-colors ${
							canNavigate
								? 'hover:bg-surface-light text-text'
								: 'text-text-muted cursor-not-allowed'
						}`}
					>
						{/* Forward chevron — IcChevronBack rotated 180° */}
						<IcChevronBack
							width={18}
							height={18}
							className="rotate-180"
						/>
					</button>
				)}
			</div>

			<KnobsRow glassesApp={glassesApp} session={session} />

			<ChatHistoryView
				session={session}
				selectedIdx={selectedIdx}
				onSelect={setSelectedIdx}
				pending={pending}
			/>

			<div className="shrink-0 p-3">
				<div className="relative">
					<textarea
						value={draftText}
						onChange={(e) => {
							const text = e.target.value
							setDraftText(text)
							send(text)
						}}
						onFocus={() => {
							// Surface the input region on glasses the moment the
							// user touches the keyboard. No-op if glasses are
							// already on chat-prompt; pushes there from chat-list
							// or chat-expanded. Doesn't yank a user looking at a
							// non-chat screen back into chat.
							void glassesApp.ensureChatPrompt()
						}}
						onKeyDown={(e) => {
							if (e.key === 'Enter' && !e.shiftKey) {
								e.preventDefault()
								onCommit()
							}
						}}
						maxLength={charLimit}
						placeholder={
							isSttMode
								? stt.state === 'listening'
									? 'Listening… (tap mic to pause)'
									: 'Tap the mic to dictate'
								: 'Type your message…'
						}
						rows={3}
						className={`w-full resize-none bg-input-bg text-text rounded-[6px] px-3 py-2 pr-16 text-[14px] outline-none border transition-colors ${
							stt.state === 'listening'
								? 'border-[#D97757]'
								: 'border-transparent focus:border-accent'
						} ${isSttMode ? 'pl-12' : ''}`}
					/>
					{isSttMode && (
						<button
							type="button"
							onClick={onToggleSttRecording}
							disabled={stt.state === 'connecting'}
							aria-label={stt.state === 'listening' ? 'Pause recording' : 'Start recording'}
							title={
								stt.state === 'connecting'
									? 'Connecting…'
									: stt.state === 'listening'
									? 'Tap to pause'
									: 'Tap to dictate'
							}
							className={`absolute top-2 left-2 inline-flex items-center justify-center size-8 rounded-full transition-colors ${
								stt.state === 'listening'
									? 'bg-[#D97757] text-white animate-pulse'
									: stt.state === 'connecting'
									? 'bg-surface-light text-text-dim'
									: stt.state === 'error'
									? 'bg-negative-alpha text-negative'
									: 'bg-surface-light text-text hover:bg-surface-lighter'
							}`}
						>
							<IcFeatPhoneVoiceInput width={16} height={16} />
						</button>
					)}
					{showCounter && charCount > 1 && (
						<span
							className={`absolute bottom-1.5 right-2 text-[10px] tabular-nums pointer-events-none ${
								overLimit ? 'text-negative' : 'text-text-dim'
							}`}
							aria-label="Prompt character count"
						>
							{charCount}/{charLimit}
						</span>
					)}
				</div>
				{isSttMode && stt.error && (
					<div className="mt-1.5 text-[11px] text-negative">
						{stt.error.message}
					</div>
				)}
			</div>

			<div className="flex items-center justify-between gap-2 px-4 py-2 border-t border-border text-[11px] text-text-dim">
				<div className="flex items-center gap-1.5 truncate min-w-0">
					<span
						className={`inline-block size-1.5 rounded-full shrink-0 ${connected ? 'bg-positive animate-pulse-dot' : 'bg-text-muted'}`}
						aria-hidden
					/>
					<span className="truncate">
						{connected
							? displayed
								? `echo: ${displayed}`
								: 'echo: (waiting)'
							: 'WS disconnected'}
					</span>
				</div>
				<span className="shrink-0">Enter to send</span>
			</div>

			{pendingPermission && (
				<PermissionOverlay
					request={pendingPermission}
					onDecide={(decision) => {
						sendPermissionResponse(pendingPermission.requestId, decision)
						setPendingPermission(null)
						void glassesApp.leaveChatPermission()
					}}
				/>
			)}
			{pendingChoice && (
				<ChoiceOverlay
					request={pendingChoice}
					onChoose={(choice) => {
						sendChoiceResponse(pendingChoice.requestId, choice)
						setPendingChoice(null)
						void glassesApp.leaveChatChoice()
					}}
				/>
			)}
		</div>
	)
}

// Tap-to-edit title row used in the chat detail header. Clicking the
// title flips it into a text input that auto-focuses and selects all
// so a quick tap-and-type replaces the whole name. Enter or blur
// commits via onCommit; Escape cancels and reverts. We deliberately
// don't ship a "Save" button — the input feels like one step instead
// of two, matching note-rename-by-tap-on-title in NotesView.
function EditableTitle({
	title,
	onCommit,
}: {
	title: string
	onCommit: (next: string) => void
}) {
	const [editing, setEditing] = useState(false)
	const [draft, setDraft] = useState(title)
	const inputRef = useRef<HTMLInputElement | null>(null)
	useEffect(() => {
		if (!editing) setDraft(title)
	}, [title, editing])
	useEffect(() => {
		if (editing && inputRef.current) {
			inputRef.current.focus()
			inputRef.current.select()
		}
	}, [editing])
	const commit = () => {
		setEditing(false)
		const cleaned = draft.trim()
		if (cleaned && cleaned !== title) onCommit(cleaned)
	}
	if (editing) {
		return (
			<input
				ref={inputRef}
				value={draft}
				onChange={(e) => setDraft(e.target.value)}
				onBlur={commit}
				onKeyDown={(e) => {
					if (e.key === 'Enter') {
						e.preventDefault()
						commit()
					} else if (e.key === 'Escape') {
						setEditing(false)
						setDraft(title)
					}
				}}
				className="text-default-title text-text bg-input-bg rounded-[4px] px-2 py-0.5 outline-none border border-accent flex-1 min-w-0"
				aria-label="Session title"
			/>
		)
	}
	return (
		<button
			type="button"
			onClick={() => setEditing(true)}
			className="text-default-title text-text truncate text-left hover:text-accent transition-colors min-w-0 flex-1"
			title="Tap to rename"
		>
			{title}
		</button>
	)
}

// Scrollable chat history. One block per committed turn; the
// currently-selected turn (whatever the glasses are showing on
// chat-prompt) gets a left-border highlight. Tapping a turn
// updates selectedIdx → glasses follow via the existing
// setChatTopics path. Pending streaming turn (if any) renders
// inline at the bottom with a 'thinking…' label and the partial
// reply growing in real time.
//
// Selection sync from glasses: when the user scrolls topics on
// chat-list, chatTopicChangeHandler updates selectedIdx here, and
// the corresponding turn ref scrolls into view (smooth, centered).
// Auto-scroll-to-bottom while pending so new tokens stay visible.
function ChatHistoryView({
	session,
	selectedIdx,
	onSelect,
	pending,
}: {
	session: Session
	selectedIdx: number
	onSelect: (idx: number) => void
	pending: {
		turnId: string
		prompt: string
		reply: string
		toolEvents?: CCToolEvent[]
	} | null
}) {
	const containerRef = useRef<HTMLDivElement | null>(null)
	const turnRefs = useRef<(HTMLButtonElement | null)[]>([])
	const pendingRef = useRef<HTMLDivElement | null>(null)

	// Scroll the selected turn into view whenever selectedIdx changes
	// (driven from either phone tap or glasses scroll). Skip while
	// pending — the auto-scroll-to-bottom effect below handles that
	// case so live tokens stay in frame.
	useEffect(() => {
		if (pending) return
		const el = turnRefs.current[selectedIdx]
		if (el) {
			el.scrollIntoView({ behavior: 'smooth', block: 'center' })
		}
	}, [selectedIdx, pending])

	// Stick to the bottom of the scrollable area while pending is
	// growing — same reason terminals do it. Uses scrollTop instead
	// of scrollIntoView so we don't fight a manual scroll: the user
	// can scroll up and we won't yank them back, but if they're at
	// the bottom we keep them there.
	useEffect(() => {
		if (!pending) return
		const c = containerRef.current
		if (!c) return
		const atBottom = c.scrollHeight - c.scrollTop - c.clientHeight < 80
		if (atBottom) {
			c.scrollTop = c.scrollHeight
		}
	}, [pending])

	if (session.turns.length === 0 && !pending) {
		return (
			<div
				ref={containerRef}
				className="flex-1 min-h-0 overflow-y-auto px-4 py-3 text-[13px] text-text-dim"
			>
				<p className="opacity-70">
					No prompts yet. Type below; the chat renders on both the
					glasses and here as you go.
				</p>
			</div>
		)
	}

	// Selected-turn left-flag color is the session's provider color
	// (Anthropic orange for Claude Code, OpenAI green for GPT, etc.).
	// resolveSessionDisplayModel + providerFor are the same lookup the
	// SessionsListPane card uses, so the colors line up across surfaces.
	// CC sessions without a picked model still get the orange flag —
	// the route is fixed even if the underlying model isn't, mirroring
	// the same fallback we shipped for SortableSessionCard's stripe in
	// 0.33.1. Without this, opening a fresh CC session showed no flag
	// on the selected turn.
	const sessionModel = resolveSessionDisplayModel(session)
	const isCC = session.provider === 'claude-code'
	const sessionProvider = providerFor(sessionModel || (isCC ? 'claude' : undefined))
	const flagColor = sessionModel || isCC ? sessionProvider.color : undefined
	return (
		<div
			ref={containerRef}
			className="flex-1 min-h-0 overflow-y-auto px-4 py-3 text-[13px] text-text"
		>
			<div className="flex flex-col gap-3">
				{session.turns.map((turn, idx) => {
					const active = idx === selectedIdx && !pending
					return (
						<button
							key={turn.id}
							ref={(el) => { turnRefs.current[idx] = el }}
							type="button"
							onClick={() => onSelect(idx)}
							className={`text-left rounded-[6px] px-3 py-2 transition-colors border-l-2 ${
								active
									? 'bg-surface-light'
									: 'hover:bg-surface-light'
							}`}
							style={{
								borderLeftColor: active && flagColor ? flagColor : 'transparent',
							}}
						>
							<div className="text-text whitespace-pre-wrap break-words">
								<span className="text-text-dim">&gt; </span>
								{sanitize(turn.prompt)}
							</div>
							<ToolEventList events={turn.toolEvents} />
							{turn.reply ? (
								<div className="mt-2 text-text whitespace-pre-wrap break-words">
									{sanitize(turn.reply)}
								</div>
							) : null}
						</button>
					)
				})}
				{pending ? (
					<div
						ref={pendingRef}
						className="rounded-[6px] px-3 py-2 border-l-2 bg-surface-light"
						style={{ borderLeftColor: flagColor || 'var(--color-positive)' }}
					>
						<div className="text-text whitespace-pre-wrap break-words">
							<span className="text-text-dim">&gt; </span>
							{sanitize(pending.prompt)}
						</div>
						<ToolEventList events={pending.toolEvents} live />
						<div className="mt-2 text-text whitespace-pre-wrap break-words">
							{sanitize(pending.reply)}
							<span
								className="ml-1 inline-block size-1.5 rounded-full align-middle animate-pulse-dot"
								style={{ backgroundColor: flagColor || 'var(--color-positive)' }}
							/>
						</div>
					</div>
				) : null}
			</div>
		</div>
	)
}

// Compact list of tool calls performed during a Claude Code turn.
// One row per `tool-use`; results are matched by toolUseId and folded
// in as a status indicator (✓ when the matching tool-result has
// arrived, an in-flight pulse otherwise). Drops anything that isn't a
// tool-use — tool-result events on their own would just duplicate
// what's already shown via the matched pair. `live` switches the
// in-flight indicator on so the pending block animates while the
// turn is still streaming.
// Renders a turn's tool stream using the toolkit's ChatToolCall (with
// expandable input/output and status indicator) instead of our
// previous one-line-per-call approximation. Pairs tool-use with its
// matching tool-result by toolUseId; the toolkit handles the rest of
// the visual treatment so we stay cohesive with the rest of the
// even-toolkit chat surfaces.
//
// `live` flips the pending in-flight tool-use to status='running'
// (toolkit shows an animated indicator). Unmatched tool-use without
// `live` falls back to 'running' too — happens for resumed sessions
// where the JSONL parse hit an open tool but never the matching
// result line. Better than rendering nothing.
function ToolEventList({
	events,
	live = false,
}: {
	events: CCToolEvent[] | undefined
	live?: boolean
}) {
	if (!events || events.length === 0) return null
	const resultsById = new Map<string, unknown>()
	for (const e of events) {
		if (e.kind === 'tool-result') resultsById.set(e.toolUseId, e.result)
	}
	const uses = events.filter((e): e is Extract<CCToolEvent, { kind: 'tool-use' }> => e.kind === 'tool-use')
	if (uses.length === 0) return null
	return (
		<div className="mt-2 flex flex-col gap-1.5">
			{uses.map((u) => {
				const result = resultsById.get(u.toolUseId)
				const hasResult = resultsById.has(u.toolUseId)
				const status: 'running' | 'complete' | 'error' = hasResult
					? 'complete'
					: live
					? 'running'
					: 'running'
				return (
					<ChatToolCall
						key={u.toolUseId}
						toolCall={{
							name: u.toolName,
							input: stringifyToolPayload(u.input),
							output: hasResult ? stringifyToolPayload(result) : undefined,
							status,
						}}
					/>
				)
			})}
		</div>
	)
}

// Coerce arbitrary tool inputs / outputs into the string shape
// ChatToolCall expects. Strings pass through; objects get JSON-
// stringified with indentation; everything else falls back to String().
// Truncation is the toolkit's responsibility (it has its own internal
// expand/collapse), so we don't slice here — only format.
function stringifyToolPayload(payload: unknown): string {
	if (payload == null) return ''
	if (typeof payload === 'string') return payload
	if (typeof payload === 'number' || typeof payload === 'boolean') return String(payload)
	try {
		return JSON.stringify(payload, null, 2)
	} catch {
		return String(payload)
	}
}

// Phone-side permission overlay. Replaces the Sprint 2 window.confirm
// placeholder. Three decisions: allow (this once), always-allow (rest
// of session), deny. Tappable buttons rather than radio + submit so
// the gesture is one tap from request to response. The card is
// dismissable via Escape (treated as deny — same behaviour as the
// previous window.confirm Cancel) so a user who doesn't want to pick
// can keep working.
function PermissionOverlay({
	request,
	onDecide,
}: {
	request: CCPermissionRequestPayload
	onDecide: (decision: 'allow' | 'deny' | 'always-allow') => void
}) {
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onDecide('deny')
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [onDecide])
	const summary = formatToolInputSummary(request.input)
	return (
		<div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-3">
			<Card className="w-full max-w-md flex flex-col gap-3 relative overflow-hidden">
				<div
					className="absolute left-0 top-0 bottom-0 w-1"
					style={{ backgroundColor: '#D97757' }}
					aria-hidden
				/>
				<h3 className="text-default-title text-text">Allow tool?</h3>
				<div className="text-[13px] text-text">
					Claude wants to run <span className="font-mono" style={{ color: '#D97757' }}>{request.toolName}</span>.
				</div>
				{summary ? (
					<pre className="text-[12px] text-text-dim font-mono bg-input-bg rounded-[6px] p-2 whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
						{summary}
					</pre>
				) : null}
				<div className="flex flex-col gap-2 mt-1">
					<button
						type="button"
						onClick={() => onDecide('allow')}
						className="h-9 rounded-[6px] bg-accent text-bg text-[13px] font-medium hover:opacity-90 transition-opacity"
					>
						Allow once
					</button>
					<button
						type="button"
						onClick={() => onDecide('always-allow')}
						className="h-9 rounded-[6px] bg-surface-light text-text text-[13px] hover:bg-surface-lighter transition-colors"
					>
						Allow for this session
					</button>
					<button
						type="button"
						onClick={() => onDecide('deny')}
						className="h-9 rounded-[6px] bg-surface-light text-negative text-[13px] hover:bg-negative-alpha transition-colors"
					>
						Deny
					</button>
				</div>
			</Card>
		</div>
	)
}

// Phone-side choice overlay. Triggered by the SDK's
// prompt_user_choice tool — Claude calls this when it needs the user
// to pick from N predefined options. Tap any option to commit; the
// dialog closes and the SDK gets the picked string back. Escape
// cancels (sends empty string, which the server's tool handler
// already treats as cancel).
function ChoiceOverlay({
	request,
	onChoose,
}: {
	request: CCChoiceRequestPayload
	onChoose: (choice: string) => void
}) {
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onChoose('')
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [onChoose])
	return (
		<div className="fixed inset-0 z-50 bg-black/60 flex items-end sm:items-center justify-center p-3">
			<Card className="w-full max-w-md flex flex-col gap-3 max-h-[85vh] relative overflow-hidden">
				<div
					className="absolute left-0 top-0 bottom-0 w-1"
					style={{ backgroundColor: '#D97757' }}
					aria-hidden
				/>
				<h3 className="text-default-title text-text">Pick one</h3>
				<div className="text-[13px] text-text whitespace-pre-wrap break-words">
					{request.question}
				</div>
				<div className="flex flex-col gap-1.5 mt-1 overflow-y-auto">
					{request.options.map((opt, idx) => (
						<button
							key={`${idx}-${opt}`}
							type="button"
							onClick={() => onChoose(opt)}
							className="h-auto min-h-9 rounded-[6px] bg-surface-light text-text text-[13px] text-left px-3 py-2 hover:bg-surface-lighter transition-colors whitespace-pre-wrap break-words"
						>
							{opt}
						</button>
					))}
				</div>
				<button
					type="button"
					onClick={() => onChoose('')}
					className="h-9 rounded-[6px] text-text-dim text-[12px] hover:text-text transition-colors"
				>
					Cancel
				</button>
			</Card>
		</div>
	)
}

// Compact glasses-layout knobs strip on the chat detail pane.
// Collapsible — most users won't touch these per-session, so the
// banner-with-chevron pattern keeps the chat history pane the focus.
// Open/closed state is persisted globally (one user pref across all
// sessions) under nutshell:chat:knobs-collapsed; default closed.
//
// Sliders mirror the same setters the Settings card uses (input
// height, topic split, topic chars, preview chars are global; token
// rate is per-session via patchSession). Each change triggers a
// glasses repush so adjustments are visible immediately.
const KNOBS_COLLAPSED_KEY = 'nutshell:chat:knobs-collapsed'

function KnobsRow({
	glassesApp,
	session,
}: {
	glassesApp: { repush: () => Promise<void> }
	session: Session
}) {
	const [collapsed, setCollapsedState] = useState(() => {
		// Default collapsed if no value stored. Anything other than the
		// literal 'false' string is collapsed — first launch lands here.
		return localStorage.getItem(KNOBS_COLLAPSED_KEY) !== 'false'
	})
	const setCollapsed = (next: boolean) => {
		setCollapsedState(next)
		localStorage.setItem(KNOBS_COLLAPSED_KEY, next ? 'true' : 'false')
	}
	const [inputH, setInputH] = useState(getChatInputHeight())
	const [split, setSplit] = useState(getTopicSplit())
	const [topicCh, setTopicCh] = useState(getTopicChars())
	const [previewCh, setPreviewCh] = useState(getPreviewChars())
	const [tokenRate, setTokenRate] = useState(session.tokenRateMs ?? DEFAULT_TOKEN_RATE_MS)
	useEffect(() => {
		setTokenRate(session.tokenRateMs ?? DEFAULT_TOKEN_RATE_MS)
	}, [session.id, session.tokenRateMs])

	const onInputH = useCallback(
		(v: number) => {
			setInputH(v)
			setChatInputHeight(v)
			void glassesApp.repush()
		},
		[glassesApp],
	)
	const onSplit = useCallback(
		(v: number) => {
			setSplit(v)
			setTopicSplit(v)
			void glassesApp.repush()
		},
		[glassesApp],
	)
	const onTopicCh = useCallback(
		(v: number) => {
			setTopicCh(v)
			setTopicChars(v)
			void glassesApp.repush()
		},
		[glassesApp],
	)
	const onPreviewCh = useCallback(
		(v: number) => {
			setPreviewCh(v)
			setPreviewChars(v)
			void glassesApp.repush()
		},
		[glassesApp],
	)
	// Per-session — patch instead of writing through a global setter.
	// 0 puts the session into async mode (full reply on done, hero
	// animation while pending).
	const onTokenRate = useCallback(
		(v: number) => {
			setTokenRate(v)
			patchSession(session.id, { tokenRateMs: v })
		},
		[session.id],
	)

	return (
		<div className="border-b border-border text-[11px] text-text-dim">
			<button
				type="button"
				onClick={() => setCollapsed(!collapsed)}
				className="w-full flex items-center justify-center gap-3 px-4 py-2 hover:bg-surface-light transition-colors"
				aria-expanded={!collapsed}
				aria-label="Toggle layout knobs"
			>
				{collapsed ? (
					<IcGuideChevronDrillDown
						width={18}
						height={18}
						className="text-text-dim"
						aria-hidden
					/>
				) : (
					<IcGuideChevronDrillUp
						width={18}
						height={18}
						className="text-text-dim"
						aria-hidden
					/>
				)}
			</button>
			{!collapsed && (
				<div className="flex flex-col gap-1.5 px-4 pb-2">
					<KnobSlider
						label="input h"
						value={inputH}
						min={CHAT_INPUT_HEIGHT_MIN}
						max={CHAT_INPUT_HEIGHT_MAX}
						step={4}
						onChange={onInputH}
						defaultLabel={CHAT_INPUT_HEIGHT_DEFAULT}
					/>
					<KnobSlider
						label="topic split"
						value={split}
						min={SPLIT_MIN}
						max={SPLIT_MAX}
						step={4}
						onChange={onSplit}
						defaultLabel={SPLIT_DEFAULT}
					/>
					<KnobSlider
						label="topic chars"
						value={topicCh}
						min={TOPIC_CHARS_MIN}
						max={TOPIC_CHARS_MAX}
						step={1}
						onChange={onTopicCh}
						defaultLabel={TOPIC_CHARS_DEFAULT}
					/>
					<KnobSlider
						label="preview chars"
						value={previewCh}
						min={CHARS_MIN}
						max={CHARS_MAX}
						step={10}
						onChange={onPreviewCh}
						defaultLabel={CHARS_DEFAULT}
					/>
					<KnobSlider
						label="token rate"
						value={tokenRate}
						min={TOKEN_RATE_MIN_MS}
						max={TOKEN_RATE_MAX_MS}
						step={20}
						onChange={onTokenRate}
						defaultLabel={DEFAULT_TOKEN_RATE_MS}
						badge={tokenRate === 0 ? 'async' : undefined}
					/>
					<VerbosityRow session={session} />
					<CounterToggle />
					<InputModeToggle session={session} />
				</div>
			)}
		</div>
	)
}

// Per-session verbosity selector — picks one of three system
// prompts at send time. 'normal' is default; 'short' caps replies
// at ~1-2 sentences for quick lookups; 'long' lifts the cap and
// asks for detail/reasoning. Stored on the session itself, so each
// chat keeps its own preference.
function VerbosityRow({ session }: { session: Session }) {
	const current: ChatVerbosity = session.verbosity ?? 'normal'
	const set = (v: ChatVerbosity) => patchSession(session.id, { verbosity: v })
	const levels: ChatVerbosity[] = ['short', 'normal', 'long']
	return (
		<label className="flex items-center gap-2">
			<span className="w-[80px] shrink-0 truncate">verbosity</span>
			<div className="flex-1 flex gap-1">
				{levels.map((v) => (
					<button
						key={v}
						type="button"
						onClick={() => set(v)}
						className={`flex-1 h-6 rounded-[4px] text-[11px] transition-colors ${
							current === v
								? 'bg-accent text-bg'
								: 'bg-surface-lighter text-text-dim hover:text-text'
						}`}
					>
						{v}
					</button>
				))}
			</div>
		</label>
	)
}

// Char-counter visibility toggle. Same row shape as the sliders so
// it sits visually with them. Reads/writes the global pref via
// setShowCounter, which broadcasts to every useShowCounter listener
// (the textarea overlay + this toggle's own state).
// Per-session input-mode toggle — text typing vs STT dictation.
// Saved on the Session itself so each chat keeps its own preference.
// Default 'text'. Affects which input surface is shown on the chat
// detail (mic button visible when on) and which gesture mapping the
// glasses chat-prompt uses (handled in batch E on the controller).
function InputModeToggle({ session }: { session: Session }) {
	const on = session.inputMode === 'stt'
	const toggle = () => {
		patchSession(session.id, { inputMode: on ? 'text' : 'stt' })
	}
	return (
		<label className="flex items-center gap-2">
			<span className="w-[80px] shrink-0 truncate">voice input</span>
			<span className="flex-1" />
			<button
				type="button"
				role="switch"
				aria-checked={on}
				onClick={toggle}
				className={`h-4 w-7 inline-flex items-center rounded-full transition-colors ${
					on ? 'bg-[#D97757]' : 'bg-surface-lighter'
				}`}
			>
				<span
					className={`size-3 rounded-full bg-bg transition-transform ${
						on ? 'translate-x-3.5' : 'translate-x-0.5'
					}`}
				/>
			</button>
		</label>
	)
}

function CounterToggle() {
	const on = useShowCounter()
	return (
		<label className="flex items-center gap-2">
			<span className="w-[80px] shrink-0 truncate">show counter</span>
			<span className="flex-1" />
			<button
				type="button"
				role="switch"
				aria-checked={on}
				onClick={() => setShowCounter(!on)}
				className={`h-4 w-7 inline-flex items-center rounded-full transition-colors ${
					on ? 'bg-accent' : 'bg-surface-lighter'
				}`}
			>
				<span
					className={`size-3 rounded-full bg-bg transition-transform ${
						on ? 'translate-x-3.5' : 'translate-x-0.5'
					}`}
				/>
			</button>
		</label>
	)
}

function KnobSlider({
	label,
	value,
	min,
	max,
	step,
	onChange,
	defaultLabel: _defaultLabel,
	badge,
}: {
	label: string
	value: number
	min: number
	max: number
	step: number
	onChange: (v: number) => void
	defaultLabel: number
	badge?: string
}) {
	return (
		<div className="flex items-center gap-2">
			<span className="w-[80px] shrink-0 truncate">{label}</span>
			<div className="flex-1">
				<Slider
					value={value}
					onChange={onChange}
					min={min}
					max={max}
					step={step}
				/>
			</div>
			<span className="w-[34px] text-right tabular-nums">
				{badge ?? value}
			</span>
		</div>
	)
}
