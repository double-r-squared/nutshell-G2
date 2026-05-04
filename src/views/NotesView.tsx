import { useCallback, useEffect, useMemo, useState } from 'react'
import {
	Button,
	Card,
	Divider,
	EmptyState,
	Input,
	InputGroup,
} from 'even-toolkit/web'
import { FileDropZone } from '../components/FileDropZone'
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
import { YellowButton } from '../components/YellowButton'
import { ConfirmDialog } from '../components/ConfirmDialog'
import {
	setIngestStatus,
	useIngestStatus,
} from '../state/ingest-status'
import {
	IcEditNew,
	IcEditShare,
	IcEditTrash,
	IcSearch,
} from 'even-toolkit/web/icons/svg-icons'
import type { Item } from '../types'
import { useAppCtx } from '../state/AppContext'
import { useAppBump, useAppState } from '../state/store'
import { loadItems, removeItem, reorderItems } from '../store'
import { errorDetail, friendlyMessage } from '../client/errors'
import { classifyIngestError } from '../state/error-routing'
import { downloadAll, downloadItem } from '../client/export'
import { ingestFile } from '../data-stream/from-file'
import { ingestLink } from '../data-stream/from-link'
import { ingestMarkdownRaw, isMarkdown } from '../data-stream/from-markdown'
import { flushPersistence } from '../persistence'
import { deleteNoteRemote } from '../client/notes-sync'
import { getActiveServer, getLlmCapableServer, listAllProjects, unregisterProject } from '../client/doc-session'
import { hasOpenRouterKey } from '../client/server-llm'
import { useSessions } from '../state/sessions'
import { ChatDetailPane, SessionsListPane } from './ChatView'

function formatTimestamp(value: number): string {
	return new Date(value).toLocaleString([], {
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
	})
}

// Pane state for the unified home page. List = the four-section
// scrollable home; chat-detail = full-screen chat detail (existing
// ChatDetailPane), reached when a session card is tapped.
type HomePane = { kind: 'list' } | { kind: 'chat-detail'; sessionId: string }

// Persisted collapse state per section. Mirrors the chat KnobsRow
// banner-collapsed pattern. Stored under per-section keys so each
// section's state is independent and survives reloads.
const COLLAPSE_STORAGE_PREFIX = 'nutshell:home:section-collapsed:'
function readCollapsed(key: string, defaultValue = false): boolean {
	const raw = localStorage.getItem(COLLAPSE_STORAGE_PREFIX + key)
	if (raw == null) return defaultValue
	return raw === 'true'
}
function writeCollapsed(key: string, value: boolean): void {
	localStorage.setItem(COLLAPSE_STORAGE_PREFIX + key, value ? 'true' : 'false')
}

// Section header — tap-to-toggle. Per the locked spec, no chevron;
// the section's body appearing/disappearing is the visual feedback.
// Header reads "Title · count" matching the old NotesView style.
function SectionHeader({
	storageKey,
	title,
	count,
	collapsed,
	onToggle,
	action,
}: {
	storageKey: string
	title: string
	count?: number
	collapsed: boolean
	onToggle: () => void
	action?: React.ReactNode
}) {
	return (
		<div className="flex items-center justify-between mt-2 px-1">
			<button
				type="button"
				onClick={onToggle}
				aria-label={`Toggle ${title}`}
				aria-expanded={!collapsed}
				className="text-large-title text-text text-left hover:text-text-dim transition-colors"
				data-storage-key={storageKey}
			>
				{title}
				{typeof count === 'number' && (
					<span className="text-text-dim"> · {count}</span>
				)}
			</button>
			{action ?? null}
		</div>
	)
}

export function NotesView() {
	const { glassesApp, store } = useAppCtx()
	const state = useAppState(store)
	// Subscribe to the bump channel so we re-render when doc-session notifies
	// (project registered/unregistered, files arrive, status flips).
	useAppBump(store)
	const items = state.items
	const sessions = useSessions()

	// Pane state — list of all four sections, OR full-screen chat detail.
	const [pane, setPane] = useState<HomePane>({ kind: 'list' })

	// Glasses → phone unity. Same wires that ChatView used to own,
	// moved here because HomeView is now the orchestrator. When the
	// glasses leave the chat surface (chat-list double-tap → chat-
	// sessions, etc.), we fall back to the list view. When the user
	// picks a session on the glasses chat-sessions screen, we open
	// that session's detail.
	useEffect(() => {
		glassesApp.setChatLeftHandler(() => setPane({ kind: 'list' }))
		return () => glassesApp.setChatLeftHandler(null)
	}, [glassesApp])
	useEffect(() => {
		glassesApp.setChatSessionPickedHandler((sessionId) => {
			setPane({ kind: 'chat-detail', sessionId })
		})
		return () => glassesApp.setChatSessionPickedHandler(null)
	}, [glassesApp])

	// Per-section collapse state. Defaults: notes expanded, sessions
	// expanded, projects collapsed-when-empty. File upload section is
	// always visible per the locked spec.
	const [sessionsCollapsed, setSessionsCollapsedState] = useState<boolean>(
		() => readCollapsed('sessions', false),
	)
	const [notesCollapsed, setNotesCollapsedState] = useState<boolean>(
		() => readCollapsed('notes', false),
	)
	const [projectsCollapsed, setProjectsCollapsedState] = useState<boolean>(
		() => readCollapsed('projects', false),
	)
	const toggleSessions = useCallback(() => {
		setSessionsCollapsedState((c) => { writeCollapsed('sessions', !c); return !c })
	}, [])
	const toggleNotes = useCallback(() => {
		setNotesCollapsedState((c) => { writeCollapsed('notes', !c); return !c })
	}, [])
	const toggleProjects = useCallback(() => {
		setProjectsCollapsedState((c) => { writeCollapsed('projects', !c); return !c })
	}, [])

	// Read-only projects feed pulled from connected Nutshell servers. Same
	// data source the glasses home list uses (listAllProjects) so the two
	// views stay in lockstep. Phone now exposes per-row unregister via
	// trash icon; registration still owned by the VS Code extension.
	const projects = useMemo(() => listAllProjects(), [state, items, sessions])

	// Gate the Sessions + Projects sections by what's actually usable:
	//   - Sessions need at least one LLM route (OpenRouter key OR a
	//     connected server reporting features.llm). Without that, every
	//     "new chat" / chat detail action would fail; better to hide the
	//     whole section than surface a dead UI.
	//   - Projects only exist when a server is connected and has
	//     registered them; without a server there's nothing to show.
	// Both checks read fresh on each render — useAppBump triggers
	// re-renders on server-connect changes, and OpenRouter key changes
	// land via Settings (which unmounts NotesView, so re-mount picks
	// up the new value).
	const hasLlm = hasOpenRouterKey() || getLlmCapableServer() !== null
	const hasServer = getActiveServer() !== null
	// Unregister-project flow uses a custom modal (ConfirmDialog) so the
	// confirm prompt matches the rest of the app's chrome rather than
	// falling through to the native iOS / browser confirm() popup.
	// Stash the in-flight target in state while the dialog is open.
	const [pendingUnregister, setPendingUnregister] = useState<
		{ serverId: string; projectId: string; name: string } | null
	>(null)
	const onUnregisterProject = useCallback(
		(serverId: string, projectId: string, name: string) => {
			setPendingUnregister({ serverId, projectId, name })
		},
		[],
	)
	const onConfirmUnregister = useCallback(async () => {
		if (!pendingUnregister) return
		const { serverId, projectId } = pendingUnregister
		setPendingUnregister(null)
		const res = await unregisterProject(serverId, projectId)
		if (!res.ok) {
			console.warn(`[home] unregister failed: ${res.reason ?? 'unknown'}`)
		}
	}, [pendingUnregister])

	const [pickedFile, setPickedFile] = useState<File | null>(null)
	const [urlInput, setUrlInput] = useState('')
	// Subscribe to the process-wide IngestStatus so extension-relayed
	// ingests (driven from main.tsx's setUrlEventHandler) also light up
	// the same loading hero this view renders.
	const status = useIngestStatus()
	const setStatus = setIngestStatus
	const busy = status.kind === 'loading'

	// Onlongest-running paths we use the shared IngestStatus slot — no
	// per-step status text. The loading hero typewriter conveys "we're
	// working" cleanly enough that the per-stage onStatus messages
	// (which were the only reason the inline status existed) become
	// console-only.

	const handleIngestedItem = useCallback(
		async (item: Item, _verb: string) => {
			await flushPersistence()
			store.state.items = loadItems()
			store.state.itemIndex = 0
			setStatus({ kind: 'success', title: item.title })
			await glassesApp.refreshItems(store.state.items)
			store.state.onChange?.()
		},
		[glassesApp, store],
	)

	const onSummarizeFile = useCallback(async () => {
		if (!pickedFile) return
		setStatus({ kind: 'loading' })
		try {
			const item = await ingestFile(pickedFile, {
				onProviderSelected: (p) => void glassesApp.setBusy(p),
				onStatus: (msg) => console.info(`[ingest] ${msg}`),
			})
			console.info(`ingestFile: ${item.title}`)
			await handleIngestedItem(item, 'Summarized')
			setPickedFile(null)
		} catch (err) {
			console.error(`ingestFile failed: ${err instanceof Error ? err.message : err}`)
			setStatus({ kind: 'error', ...classifyIngestError(err) })
		} finally {
			await glassesApp.clearBusy()
		}
	}, [pickedFile, glassesApp, handleIngestedItem])

	const onUploadMarkdown = useCallback(async () => {
		if (!pickedFile) return
		if (!isMarkdown(pickedFile, pickedFile.name)) {
			setStatus({ kind: 'error', message: 'Upload-as-Markdown needs a .md file.' })
			return
		}
		setStatus({ kind: 'loading' })
		try {
			const item = await ingestMarkdownRaw(pickedFile)
			console.info(`ingestMarkdownRaw: ${item.title}`)
			await handleIngestedItem(item, 'Uploaded')
			setPickedFile(null)
		} catch (err) {
			console.error(`ingestMarkdownRaw failed: ${err instanceof Error ? err.message : err}`)
			setStatus({ kind: 'error', ...classifyIngestError(err) })
		}
	}, [pickedFile, handleIngestedItem])

	const onSendUrl = useCallback(async () => {
		const url = urlInput.trim()
		if (!url) return
		setStatus({ kind: 'loading' })
		try {
			const result = await ingestLink(url, {
				onProviderSelected: (p) => void glassesApp.setBusy(p),
				onStatus: (msg) => console.info(`[ingest] ${msg}`),
			})
			console.info(
				`ingestLink: ${result.item.title}${result.viaJinaFallback ? ' (jina fallback)' : ''}`,
			)
			await flushPersistence()
			store.state.items = loadItems()
			store.state.itemIndex = 0
			if (result.viaJinaFallback) {
				setStatus({
					kind: 'warning',
					title: result.item.title,
					message: 'Served from Jina · LLM failed',
					detail: errorDetail(result.llmError) ?? {
						message: friendlyMessage(result.llmError),
					},
				})
			} else {
				setStatus({ kind: 'success', title: result.item.title })
			}
			await glassesApp.refreshItems(store.state.items)
			store.state.onChange?.()
			setUrlInput('')
		} catch (err) {
			console.error(`ingestLink failed: ${err instanceof Error ? err.message : err}`)
			setStatus({ kind: 'error', ...classifyIngestError(err) })
		} finally {
			await glassesApp.clearBusy()
		}
	}, [urlInput, glassesApp, store])

	const onDeleteNote = useCallback(
		async (id: string) => {
			const next = removeItem(id)
			store.state.items = next
			if (store.state.itemIndex >= next.length) {
				store.state.itemIndex = Math.max(0, next.length - 1)
			}
			store.state.onChange?.()
			await glassesApp.refreshItems(next).catch(() => {})
			void flushPersistence()
			if (getActiveServer()) {
				void deleteNoteRemote(id).catch(() => {})
			}
		},
		[glassesApp, store],
	)

	const onExportAll = useCallback(() => {
		const count = downloadAll(loadItems())
		console.info(`exported ${count} item${count === 1 ? '' : 's'} to markdown`)
	}, [])

	// Drag-to-reorder commit. dnd-kit gives us the dragged id and the
	// id we landed over; we look up the indices, run the store mutation,
	// re-sync state.items, and push the new order to the glasses. The
	// glasses home list is built from state.items so the new order
	// appears on the next render. Local-only — no server sync.
	// Hold-to-drag activation on both sensors so a quick swipe scrolls
	// the feed normally; only a 250 ms hold (with <8 px wiggle) starts a
	// drag. Pairs with `touchAction: 'manipulation'` on the Card so the
	// browser's vertical pan stays available — `touchAction: 'none'`
	// (the previous setting) was eating scroll on the entire card
	// surface, which was the immediate UX symptom. The reorder snap-
	// back was a separate data-layer bug; see store.ts reorderItems.
	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
		useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
	)
	const onDragEnd = useCallback(
		async (event: DragEndEvent) => {
			const { active, over } = event
			if (!over || active.id === over.id) return
			const fromIdx = items.findIndex((i) => i.id === active.id)
			const toIdx = items.findIndex((i) => i.id === over.id)
			if (fromIdx < 0 || toIdx < 0) return
			const next = reorderItems(fromIdx, toIdx)
			store.state.items = next
			store.state.onChange?.()
			await glassesApp.refreshItems(next).catch(() => {})
			void flushPersistence()
		},
		[items, glassesApp, store],
	)

	const fileIsMarkdown = !!pickedFile && isMarkdown(pickedFile, pickedFile.name)

	// Detail mode takes the whole screen — chat detail flow stays
	// unchanged from the old standalone ChatView.
	if (pane.kind === 'chat-detail') {
		return (
			// `key` forces a remount when navigating between sessions —
			// without it React reuses the same ChatDetailPane instance
			// across sessionId changes (forward-chevron navigation), and
			// every useState (pending, pendingPermission, selectedIdx,
			// draftText) carries over from the previous session. The phone
			// then pushes stale streamText to the glasses via
			// setChatTopics, so the bleed shows up on both surfaces.
			<ChatDetailPane
				key={pane.sessionId}
				sessionId={pane.sessionId}
				onBack={() => setPane({ kind: 'list' })}
				onNavigate={(nextId) => setPane({ kind: 'chat-detail', sessionId: nextId })}
			/>
		)
	}

	return (
		<>
		<div className="flex flex-col gap-3 p-4">
			{/* Upload — drop zone fills with file details when a file is
			    picked (custom FileDropZone instead of toolkit FileUpload's
			    drop-zone-plus-chip layout) and action buttons appear
			    underneath. The X in the filled state clears the file.
			    Per the locked spec this section never collapses — it
			    sits at the top of the home page always-visible. */}
			<Card>
				<FileDropZone
					accept=".txt,.md,.pdf,.png,.jpg,.jpeg,.webp,.gif,text/plain,text/markdown,application/pdf,image/*"
					file={pickedFile}
					onFiles={(files) => setPickedFile(files[0] ?? null)}
					label="Drop a file or tap to browse"
				/>
				{pickedFile && (
					<div className="flex gap-2 mt-3">
						<Button
							onClick={onSummarizeFile}
							disabled={busy}
							className="flex-1 h-9"
						>
							Summarize
						</Button>
						{fileIsMarkdown && (
							<Button
								variant="secondary"
								onClick={onUploadMarkdown}
								disabled={busy}
								className="flex-1 h-9"
							>
								Upload
							</Button>
						)}
					</div>
				)}
			</Card>

			{/* Article URL — title removed, just the bonded input + Go. */}
			<Card>
				<InputGroup>
					<Input
						type="url"
						placeholder="https://example.com/article"
						value={urlInput}
						onChange={(e) => setUrlInput(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === 'Enter') void onSendUrl()
						}}
					/>
					<YellowButton
						onClick={onSendUrl}
						disabled={busy || !urlInput.trim()}
						tone={urlInput.trim() ? 'yellow' : 'auto'}
						aria-label="Fetch URL"
					>
						<IcSearch width={18} height={18} />
					</YellowButton>
				</InputGroup>
			</Card>

			<Divider className="mt-2 opacity-60" />

			{/* Sessions section — chat sessions list. Hidden entirely when
			    no LLM route is available (no OpenRouter key + no
			    connected server with features.llm); without one, every
			    "new chat" or session detail would dead-end on a routing
			    failure, so cleaner to remove the surface. */}
			{hasLlm && (
				<>
					<SectionHeader
						storageKey="sessions"
						title="Sessions"
						count={sessions.length}
						collapsed={sessionsCollapsed}
						onToggle={toggleSessions}
					/>
					{!sessionsCollapsed && (
						<SessionsListPane
							onOpen={(id) => setPane({ kind: 'chat-detail', sessionId: id })}
						/>
					)}
				</>
			)}

			{/* Notes feed. Each note is its own Card with two icon-buttons in
			    the top-right corner: share-out (export) and trash (delete). */}
			<SectionHeader
				storageKey="notes"
				title="Notes"
				count={items.length}
				collapsed={notesCollapsed}
				onToggle={toggleNotes}
				action={items.length > 0 && !notesCollapsed ? (
					<Button variant="ghost" size="sm" onClick={onExportAll}>
						Export all
					</Button>
				) : undefined}
			/>
			{!notesCollapsed && (
				items.length === 0 ? (
					<Card>
						<EmptyState
							icon={<IcEditNew width={28} height={28} />}
							title="No notes yet"
							description="Drop a file or paste a URL above to capture your first note."
						/>
					</Card>
				) : (
					<DndContext sensors={sensors} onDragEnd={(e) => void onDragEnd(e)}>
						<SortableContext
							items={items.map((it) => it.id)}
							strategy={verticalListSortingStrategy}
						>
							<div className="flex flex-col gap-3">
								{items.map((it) => (
									<SortableNoteCard
										key={it.id}
										item={it}
										onExport={() => downloadItem(it)}
										onDelete={() => void onDeleteNote(it.id)}
									/>
								))}
							</div>
						</SortableContext>
					</DndContext>
				)
			)}

			{/* Projects feed — only shown when a server is connected,
			    since projects only exist server-side. With no server
			    there's nothing to register against and no list to
			    display, so the section adds nothing but visual noise. */}
			{hasServer && (
				<>
					<SectionHeader
						storageKey="projects"
						title="Projects"
						count={projects.length}
						collapsed={projectsCollapsed}
						onToggle={toggleProjects}
					/>
					{!projectsCollapsed && (
						projects.length === 0 ? (
							<Card>
								<EmptyState
									icon={<IcEditNew width={28} height={28} />}
									title="No projects"
									description="Register projects through the VS Code extension."
								/>
							</Card>
						) : (
							<div className="flex flex-col gap-3">
								{projects.map((p) => (
									<Card
										key={`${p.serverId}:${p.projectId}`}
										className="shadow-md"
									>
										<div className="flex items-start justify-between gap-3">
											<div className="min-w-0 flex-1">
												<div className="text-default-title text-text break-words">
													{p.name}
												</div>
												<div className="text-[13px] text-text-dim tracking-[-0.13px] mt-1">
													{p.fileCount} file{p.fileCount === 1 ? '' : 's'}
												</div>
											</div>
											<button
												type="button"
												onClick={() => void onUnregisterProject(p.serverId, p.projectId, p.name)}
												aria-label={`Unregister ${p.name}`}
												title="Unregister project"
												className="size-8 inline-flex items-center justify-center rounded-[6px] text-negative hover:bg-negative-alpha transition-colors shrink-0"
											>
												<IcEditTrash width={18} height={18} />
											</button>
										</div>
									</Card>
								))}
							</div>
						)
					)}
				</>
			)}
		</div>
		<ConfirmDialog
			open={pendingUnregister !== null}
			title={pendingUnregister ? `Unregister "${pendingUnregister.name}"?` : ''}
			message="The project will be removed from this server. The VS Code extension can re-register it on its next heartbeat."
			variant="danger"
			confirmLabel="Unregister"
			onCancel={() => setPendingUnregister(null)}
			onConfirm={() => void onConfirmUnregister()}
		/>
		</>
	)
}

// One row of the notes feed — wrapped as a `useSortable` so dnd-kit
// can drive its translate while dragging. The whole Card is the drag
// surface; PointerSensor's activation distance keeps a tap on the
// export / delete buttons from being interpreted as a drag start.
function SortableNoteCard({
	item,
	onExport,
	onDelete,
}: {
	item: Item
	onExport: () => void
	onDelete: () => void
}) {
	const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
		useSortable({ id: item.id })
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
		>
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0 flex-1">
					<h3 className="text-default-title text-text break-words">
						{item.title}
					</h3>
					<p className="text-[13px] text-text-dim tracking-[-0.13px] mt-1">
						{item.sections.length} section
						{item.sections.length !== 1 ? 's' : ''} ·{' '}
						{formatTimestamp(item.createdAt)}
					</p>
				</div>
				<div className="flex items-center gap-1 shrink-0">
					<button
						type="button"
						onPointerDown={(e) => e.stopPropagation()}
						onClick={onExport}
						aria-label="Export"
						title="Export"
						className="size-8 inline-flex items-center justify-center rounded-[6px] text-text hover:bg-surface-light transition-colors"
					>
						<IcEditShare width={18} height={18} />
					</button>
					<button
						type="button"
						onPointerDown={(e) => e.stopPropagation()}
						onClick={onDelete}
						aria-label="Delete"
						title="Delete"
						className="size-8 inline-flex items-center justify-center rounded-[6px] text-negative hover:bg-negative-alpha transition-colors"
					>
						<IcEditTrash width={18} height={18} />
					</button>
				</div>
			</div>
		</Card>
	)
}
