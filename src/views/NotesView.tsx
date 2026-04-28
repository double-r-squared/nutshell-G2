import { useCallback, useState } from 'react'
import {
	Button,
	Card,
	Divider,
	EmptyState,
	FileUpload,
	Input,
	InputGroup,
} from 'even-toolkit/web'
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
import { IngestStatus as IngestStatusView } from '../components/IngestStatus'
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
import { downloadAll, downloadItem } from '../client/export'
import { ingestFile } from '../data-stream/from-file'
import { ingestLink } from '../data-stream/from-link'
import { ingestMarkdownRaw, isMarkdown } from '../data-stream/from-markdown'
import { flushPersistence } from '../persistence'
import { deleteNoteRemote } from '../client/notes-sync'
import { getActiveServer, listAllProjects } from '../client/doc-session'

function formatTimestamp(value: number): string {
	return new Date(value).toLocaleString([], {
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
	})
}

export function NotesView() {
	const { glassesApp, store } = useAppCtx()
	const state = useAppState(store)
	// Subscribe to the bump channel so we re-render when doc-session notifies
	// (project registered/unregistered, files arrive, status flips).
	useAppBump(store)
	const items = state.items

	// Read-only projects feed pulled from connected Nutshell servers. Same
	// data source the glasses home list uses (listAllProjects) so the two
	// views stay in lockstep. The VS Code extension owns registration; the
	// phone just mirrors. Hidden entirely when there's nothing yet.
	const projects = listAllProjects()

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
			setStatus({
				kind: 'error',
				message: friendlyMessage(err),
				detail: errorDetail(err) ?? undefined,
			})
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
			setStatus({
				kind: 'error',
				message: friendlyMessage(err),
				detail: errorDetail(err) ?? undefined,
			})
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
			setStatus({
				kind: 'error',
				message: friendlyMessage(err),
				detail: errorDetail(err) ?? undefined,
			})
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

	return (
		<div className="flex flex-col gap-3 p-4">
			{/* Upload — drop zone + action buttons appear once a file is picked.
			    Title removed; the drop zone's "Drop a file or tap to browse"
			    label carries the affordance. The toolkit's FileUpload has a
			    content-sized inner drop zone (icon + label + p-6) so we let
			    the card snap to that natural height instead of trying to
			    stretch it. */}
			<Card>
				<FileUpload
					accept=".txt,.md,.pdf,.png,.jpg,.jpeg,.webp,.gif,text/plain,text/markdown,application/pdf,image/*"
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
								Upload as Markdown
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

			{/* Reserved status slot — fixed footprint, content swaps between
			    idle / loading hero / success / dismissable error. Sits between
			    the input cards and the notes feed so the page doesn't shift
			    when ingest state changes. */}
			<IngestStatusView
				status={status}
				onDismissError={() => setStatus({ kind: 'idle' })}
				onSuccessFaded={() => setStatus({ kind: 'idle' })}
			/>

			{/* Projects feed — read-only mirror of the connected server's project
			    list. Hidden when there is no connected server or no projects.
			    The VS Code extension owns registration; the phone just shows
			    what's loaded so the user can see at a glance.
			    Divider above the header separates "things you can ingest"
			    (upload + URL) from "things already loaded" (projects + notes). */}
			{projects.length > 0 && (
				<>
					<Divider className="mt-2 opacity-60" />
					<div className="flex items-center justify-between mt-2 px-1">
						<h2 className="text-large-title text-text">
							Projects{' '}
							<span className="text-text-dim">· {projects.length}</span>
						</h2>
					</div>
					<div className="flex flex-col gap-3">
						{projects.map((p) => (
							<Card
								key={`${p.serverId}:${p.projectId}`}
								className="shadow-md"
							>
								<span className="text-default-title text-text break-words">
									{p.name}{' '}
									<span className="text-text-dim">
										· {p.fileCount} file{p.fileCount === 1 ? '' : 's'}
									</span>
								</span>
							</Card>
						))}
					</div>
				</>
			)}

			{/* Notes feed. Each note is its own Card with two icon-buttons in
			    the top-right corner: share-out (export) and trash (delete). */}
			<div className="flex items-center justify-between mt-2 px-1">
				<h2 className="text-large-title text-text">
					Notes <span className="text-text-dim">· {items.length}</span>
				</h2>
				{items.length > 0 && (
					<Button variant="ghost" size="sm" onClick={onExportAll}>
						Export all
					</Button>
				)}
			</div>

			{items.length === 0 ? (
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
			)}
		</div>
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
