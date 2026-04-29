import { useCallback, useEffect, useRef, useState } from 'react'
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
//   sessions list  <->  chat detail
//
// Sessions list mirrors NotesView's feed (drag-to-reorder, Card per
// row, X to delete). Detail reuses long-form-view's shape: topic list
// on the left (one row per turn, newest at top, default selection =
// most recent), expanded turn on the right, an input panel pinned to
// the bottom whose TOP edge is draggable to grow / shrink the input
// area at the expense of the panes above.

const INPUT_DEFAULT_HEIGHT = 96
const INPUT_MIN_HEIGHT = 56
const INPUT_MAX_HEIGHT = 320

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
	const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
		useSortable({ id: session.id })
	const lastTurn = session.turns[session.turns.length - 1]
	const summary = lastTurn?.reply || lastTurn?.prompt || 'No messages yet'
	return (
		<Card
			ref={setNodeRef}
			{...attributes}
			{...listeners}
			className="shadow-md cursor-grab active:cursor-grabbing"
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

// ── Chat detail ───────────────────────────────────────────────────────────────

function ChatDetailPane({
	sessionId,
	onBack,
}: {
	sessionId: string
	onBack: () => void
}) {
	const sessions = useSessions()
	const session = sessions.find((s) => s.id === sessionId)
	const [activeTurnIdx, setActiveTurnIdx] = useState<number>(() => {
		const len = session?.turns.length ?? 0
		return len === 0 ? -1 : len - 1
	})
	const [inputHeight, setInputHeight] = useState(INPUT_DEFAULT_HEIGHT)
	const [draftText, setDraftText] = useState('')
	const dragStartY = useRef<number | null>(null)
	const dragStartHeight = useRef<number>(INPUT_DEFAULT_HEIGHT)

	// /chat/keys WS — phone sends each keystroke, server echoes back.
	// `displayed` is the latest server-confirmed text; `connected`
	// drives a small inline indicator so the user can see whether the
	// echo loop is live.
	const { connected, displayed, send } = useChatKeys(sessionId)

	useEffect(() => {
		// If turns are added while we're viewing, follow the most recent.
		if (!session) return
		if (activeTurnIdx === session.turns.length - 2) {
			setActiveTurnIdx(session.turns.length - 1)
		}
	}, [session, activeTurnIdx])

	const onDragStart = useCallback(
		(e: React.PointerEvent<HTMLDivElement>) => {
			dragStartY.current = e.clientY
			dragStartHeight.current = inputHeight
			e.currentTarget.setPointerCapture(e.pointerId)
		},
		[inputHeight],
	)

	const onDragMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
		if (dragStartY.current == null) return
		// Dragging up GROWS the panel (negative deltaY → larger height).
		const delta = dragStartY.current - e.clientY
		const next = Math.min(
			INPUT_MAX_HEIGHT,
			Math.max(INPUT_MIN_HEIGHT, dragStartHeight.current + delta),
		)
		setInputHeight(next)
	}, [])

	const onDragEnd = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
		dragStartY.current = null
		try {
			e.currentTarget.releasePointerCapture(e.pointerId)
		} catch {}
	}, [])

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
	}, [draftText, session])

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

	const activeTurn = activeTurnIdx >= 0 ? session.turns[activeTurnIdx] : null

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

			<div
				className="flex flex-1 min-h-0"
				style={{ height: `calc(100% - ${inputHeight}px - 48px)` }}
			>
				<div className="w-1/3 min-w-[120px] border-r border-border overflow-y-auto p-2">
					{session.turns.length === 0 ? (
						<div className="text-[13px] text-text-dim p-2">
							No turns yet. Type below to start.
						</div>
					) : (
						<div className="flex flex-col gap-1">
							{session.turns.map((t, i) => (
								<button
									key={t.id}
									type="button"
									onClick={() => setActiveTurnIdx(i)}
									className={`text-left px-2 py-1.5 rounded-[6px] text-[13px] tracking-[-0.13px] truncate transition-colors ${
										i === activeTurnIdx
											? 'bg-surface-light text-text'
											: 'text-text-dim hover:bg-surface-light hover:text-text'
									}`}
								>
									{t.prompt || '(empty prompt)'}
								</button>
							))}
						</div>
					)}
				</div>

				<div className="flex-1 overflow-y-auto p-3">
					{activeTurn ? (
						<div className="flex flex-col gap-3">
							<div>
								<div className="text-[12px] text-text-dim uppercase tracking-wider mb-1">
									You
								</div>
								<div className="text-[15px] text-text break-words whitespace-pre-wrap">
									{activeTurn.prompt}
								</div>
							</div>
							{activeTurn.reply ? (
								<div>
									<div className="text-[12px] text-text-dim uppercase tracking-wider mb-1">
										Assistant
									</div>
									<div className="text-[15px] text-text break-words whitespace-pre-wrap">
										{activeTurn.reply}
									</div>
								</div>
							) : (
								<div className="text-[13px] text-text-dim italic">
									Reply pipeline lands in v2 — for now this turn shows just the
									prompt that was committed.
								</div>
							)}
						</div>
					) : (
						<div className="text-[13px] text-text-dim italic">
							Pick a turn on the left to see it expanded here, or type a new
							prompt below to start.
						</div>
					)}
				</div>
			</div>

			{/* Draggable top edge — only the top moves. Sides + bottom are
			    anchored to the bottom of the view. */}
			<div
				role="separator"
				aria-orientation="horizontal"
				aria-label="Resize input panel"
				onPointerDown={onDragStart}
				onPointerMove={onDragMove}
				onPointerUp={onDragEnd}
				onPointerCancel={onDragEnd}
				className="h-1.5 bg-border-light hover:bg-accent cursor-ns-resize transition-colors shrink-0"
				style={{ touchAction: 'none' }}
			/>

			<div
				className="flex flex-col gap-2 p-3 bg-surface border-t border-border shrink-0"
				style={{ height: inputHeight }}
			>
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
					className="flex-1 min-h-0 resize-none bg-input-bg text-text rounded-[6px] px-3 py-2 text-[14px] outline-none border border-transparent focus:border-accent transition-colors"
				/>
				<div className="flex items-center justify-between gap-2 text-[11px] text-text-dim">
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
		</div>
	)
}
