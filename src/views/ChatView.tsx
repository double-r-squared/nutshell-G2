import { useCallback, useEffect, useState } from 'react'
import {
	Button,
	Card,
	EmptyState,
} from 'even-toolkit/web'
import {
	IcChevronBack,
	IcEditNew,
	IcEditTrash,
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
import type { Session } from '../types'
import {
	appendTurn,
	createSession,
	markSessionActive,
	removeSession,
	reorderSessions,
	useSessions,
} from '../state/sessions'
import { useChatKeys } from '../client/chat-ws'

// Top-level Chat view. Internal navigation is one level deep:
//
//   sessions list  <->  chat detail (typing surface on phone)
//
// All chat *display* lives on the glasses — title + prompt history
// + a live input region driven by the WS keystroke echo. The phone's
// chat detail screen exists only to capture typing: a textarea,
// commit + back affordances, plus a small status row.

type Pane = { kind: 'list' } | { kind: 'detail'; sessionId: string }

export function ChatView() {
	const [pane, setPane] = useState<Pane>({ kind: 'list' })

	if (pane.kind === 'list') {
		return <SessionsListPane onOpen={(id) => setPane({ kind: 'detail', sessionId: id })} />
	}
	return (
		<ChatDetailPane
			sessionId={pane.sessionId}
			onBack={() => setPane({ kind: 'list' })}
		/>
	)
}

// ── Sessions list ─────────────────────────────────────────────────────────────

function SessionsListPane({ onOpen }: { onOpen: (id: string) => void }) {
	const sessions = useSessions()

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
		<div className="flex flex-col gap-3 p-4">
			<div className="flex items-center justify-between mt-1 px-1">
				<h2 className="text-large-title text-text">
					Sessions <span className="text-text-dim">· {sessions.length}</span>
				</h2>
				<Button onClick={onNew} className="h-9">
					<IcEditNew width={16} height={16} className="mr-1" />
					New chat
				</Button>
			</div>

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

function SortableSessionCard({
	session,
	onOpen,
	onDelete,
}: {
	session: Session
	onOpen: () => void
	onDelete: () => void
}) {
	// Drag listeners on the explicit handle, NOT the whole card. With
	// the listeners on the card AND onClick={onOpen}, dnd-kit's
	// PointerSensor delay-activation occasionally swallowed the click —
	// hold-to-drag worked but tap-to-open didn't. Splitting the surfaces
	// makes both gestures unambiguous: drag from the handle, tap
	// anywhere else to open.
	const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
		useSortable({ id: session.id })
	const lastTurn = session.turns[session.turns.length - 1]
	const summary = lastTurn?.reply || lastTurn?.prompt || 'No messages yet'
	return (
		<Card
			ref={setNodeRef}
			className="shadow-md cursor-pointer"
			style={{
				transform: CSS.Transform.toString(transform),
				transition,
				opacity: isDragging ? 0.6 : 1,
				touchAction: 'manipulation',
			}}
			onClick={onOpen}
		>
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0 flex-1">
					<h3 className="text-default-title text-text break-words">
						{session.title}
					</h3>
					<p className="text-[13px] text-text-dim tracking-[-0.13px] mt-1 truncate">
						{summary}
					</p>
				</div>
				<div className="flex items-center gap-1 shrink-0">
					<button
						type="button"
						{...attributes}
						{...listeners}
						aria-label="Drag to reorder"
						title="Drag to reorder"
						onClick={(e) => e.stopPropagation()}
						className="size-8 inline-flex items-center justify-center rounded-[6px] text-text-dim hover:text-text hover:bg-surface-light transition-colors cursor-grab active:cursor-grabbing"
						style={{ touchAction: 'none' }}
					>
						<DragHandleIcon />
					</button>
					<button
						type="button"
						onPointerDown={(e) => e.stopPropagation()}
						onClick={(e) => {
							e.stopPropagation()
							onDelete()
						}}
						aria-label="Delete chat"
						className="size-8 inline-flex items-center justify-center rounded-[6px] text-negative hover:bg-negative-alpha transition-colors"
					>
						<IcEditTrash width={18} height={18} />
					</button>
				</div>
			</div>
		</Card>
	)
}

// Six-dot grab affordance — same SVG NotesView used to ship before the
// whole-card-draggable rework. Stroke uses currentColor so the row's
// hover state recolors the dots cleanly.
function DragHandleIcon() {
	return (
		<svg
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="currentColor"
			aria-hidden="true"
		>
			<circle cx="9" cy="6" r="1.4" />
			<circle cx="9" cy="12" r="1.4" />
			<circle cx="9" cy="18" r="1.4" />
			<circle cx="15" cy="6" r="1.4" />
			<circle cx="15" cy="12" r="1.4" />
			<circle cx="15" cy="18" r="1.4" />
		</svg>
	)
}

// ── Chat detail ───────────────────────────────────────────────────────────────

function ChatDetailPane({
	sessionId,
	onBack,
}: {
	sessionId: string
	onBack: () => void
}) {
	const { glassesApp } = useAppCtx()
	const sessions = useSessions()
	const session = sessions.find((s) => s.id === sessionId)
	const [draftText, setDraftText] = useState('')
	const { connected, displayed, send } = useChatKeys(sessionId)

	// Hand the glasses the chat screen on mount + re-seed when turns
	// change (so a fresh commit shows up in the on-glass history pane).
	useEffect(() => {
		if (!session) return
		const prompts = session.turns.map((t) => t.prompt).filter(Boolean)
		void glassesApp.enterChat({ title: session.title, historyPrompts: prompts })
		// Run once per (sessionId, turn-count). No cleanup — glasses
		// stay on the chat screen if the user navigates away on the
		// phone; tapping the input region on the glasses exits.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [sessionId, session?.turns.length])

	// Forward each new echo onto the glasses input region.
	useEffect(() => {
		if (!connected) return
		void glassesApp.updateChatInput(displayed)
	}, [connected, displayed, glassesApp])

	const onCommit = useCallback(() => {
		const text = draftText.trim()
		if (!text || !session) return
		appendTurn(session.id, {
			id: `turn-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
			prompt: text,
			reply: '',
			createdAt: Date.now(),
		})
		setDraftText('')
		send('')
	}, [draftText, session, send])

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
				<span className="text-default-title text-text truncate">
					{session.title}
				</span>
			</div>

			<div className="px-4 py-3 text-[13px] text-text-dim border-b border-border">
				The chat is rendered on the glasses. The phone is the typing
				surface — what you type echoes onto the glasses input region in
				real time. Tap the input region on the glasses to exit chat.
			</div>

			<div className="flex-1 min-h-0 p-3">
				<textarea
					value={draftText}
					onChange={(e) => {
						const text = e.target.value
						setDraftText(text)
						send(text)
					}}
					onKeyDown={(e) => {
						if (e.key === 'Enter' && !e.shiftKey) {
							e.preventDefault()
							onCommit()
						}
					}}
					placeholder="Type your message…"
					className="w-full h-full resize-none bg-input-bg text-text rounded-[6px] px-3 py-2 text-[14px] outline-none border border-transparent focus:border-accent transition-colors"
				/>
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
				<span className="shrink-0">Enter to commit</span>
			</div>
		</div>
	)
}
