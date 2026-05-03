import { useCallback, useEffect, useRef, useState } from 'react'
import { AppShell } from 'even-toolkit/web'
import {
	IcFeatStocks,
	IcMenuGear,
	IcMenuHome,
} from 'even-toolkit/web/icons/svg-icons'
import { NotesView } from './views/NotesView'
import { SettingsView } from './views/SettingsView'
import { UsageView } from './views/UsageView'
import {
	SyncDiscardFlow,
	type ServerOnlyItem,
} from './modals/SyncDiscardFlow'
import { ThemeToggle } from './components/ThemeToggle'
import { ServerUpdatingBanner } from './components/ServerUpdatingBanner'
import { ServerUpdatingOverlay } from './components/ServerUpdatingOverlay'
import { LoadingPopup } from './components/LoadingPopup'
import { useNavigationRequest } from './state/error-navigation'
import { useAppCtx } from './state/AppContext'
import { useAppBump } from './state/store'
import { addItem, loadItems } from './store'
import { flushPersistence } from './persistence'
import {
	deleteNoteRemote,
	fetchNoteRemote,
	getAutoSync,
	reconcileWithServer,
} from './client/notes-sync'
import { getActiveServer } from './client/doc-session'

interface AppProps {
	bridgeReady: boolean
}

// Single home page (NotesView) is the root, with two sub-views: usage
// and settings. Each sub-view's nav button swaps to a Home icon while
// active so the user has a one-tap return path. Theme toggle stays
// pinned on the left across all three.
type ViewKey = 'notes' | 'usage' | 'settings'

export function App({ bridgeReady }: AppProps) {
	const { glassesApp, store } = useAppCtx()
	useAppBump(store)
	const [view, setView] = useState<ViewKey>('notes')
	const [syncPrompt, setSyncPrompt] = useState<ServerOnlyItem[] | null>(null)
	const [syncing, setSyncing] = useState(false)

	// LoadingPopup error state's "see settings for more detail" link
	// writes a navigation request — consume it here to flip to the
	// settings sub-view. The relevant Recent-errors card consumes the
	// same request to expand + pulse the most recent row.
	const navRequest = useNavigationRequest()
	useEffect(() => {
		if (!navRequest) return
		if (view !== 'settings') setView('settings')
	}, [navRequest, view])

	useEffect(() => {
		const w = window as Window & {
			__nutshellShowSync?: (items: ServerOnlyItem[]) => void
			__nutshellAutoSync?: (items: ServerOnlyItem[]) => void
		}
		w.__nutshellShowSync = (items) => setSyncPrompt(items)
		w.__nutshellAutoSync = (items) => {
			void (async () => {
				setSyncing(true)
				try {
					await onSyncRef.current?.(items)
				} finally {
					setSyncing(false)
				}
			})()
		}
		return () => {
			delete w.__nutshellShowSync
			delete w.__nutshellAutoSync
		}
	}, [])

	const onSync = useCallback(
		async (items: ServerOnlyItem[]) => {
			const fetched = []
			for (const s of items) {
				const it = await fetchNoteRemote(s.id)
				if (it) fetched.push(it)
			}
			if (fetched.length === 0) return
			for (const it of fetched) addItem(it)
			await flushPersistence()
			store.state.items = loadItems()
			await glassesApp.refreshItems(store.state.items)
			store.state.onChange?.()
			console.info(`[reconcile] synced ${fetched.length} notes from server`)
		},
		[glassesApp, store],
	)
	// Stash onSync in a ref so the window-bound auto-sync handler can
	// reach the latest closure without re-binding the listener every
	// render (which would race the call from main.tsx).
	const onSyncRef = useRef(onSync)
	useEffect(() => { onSyncRef.current = onSync }, [onSync])

	const onDiscard = useCallback(async (items: ServerOnlyItem[]) => {
		for (const s of items) {
			await deleteNoteRemote(s.id)
		}
		console.info(`[reconcile] discarded ${items.length} server-only notes`)
	}, [])

	const header = (
		<div className="px-3 pt-2 pb-1 flex items-center gap-2">
			<ThemeToggle />
			<div className="flex-1" />
			{view === 'usage' ? (
				<IconButton
					label="Home"
					onClick={() => setView('notes')}
					icon={<IcMenuHome width={22} height={22} />}
				/>
			) : (
				<IconButton
					label="Usage"
					onClick={() => setView('usage')}
					icon={<IcFeatStocks width={22} height={22} />}
				/>
			)}
			{view === 'settings' ? (
				<IconButton
					label="Home"
					onClick={() => setView('notes')}
					icon={<IcMenuHome width={22} height={22} />}
				/>
			) : (
				<IconButton
					label="Settings"
					onClick={() => setView('settings')}
					icon={<IcMenuGear width={22} height={22} />}
				/>
			)}
		</div>
	)

	return (
		<>
			<ServerUpdatingBanner />
			<AppShell header={header}>
				{view === 'settings' ? (
					<SettingsView bridgeReady={bridgeReady} />
				) : view === 'usage' ? (
					<UsageView />
				) : (
					<NotesView />
				)}
			</AppShell>
			<SyncDiscardFlow
				open={syncPrompt !== null}
				serverOnly={syncPrompt ?? []}
				onClose={() => setSyncPrompt(null)}
				onSync={onSync}
				onDiscard={onDiscard}
			/>
			<ServerUpdatingOverlay />
			<LoadingPopup />
			{syncing && <SyncingOverlay />}
		</>
	)
}

// Centered spinner + caption while auto-sync fetches server-only
// notes. Shown only when the auto-sync setting is on; with auto-sync
// off the SyncDiscardFlow modal handles user-driven sync instead.
function SyncingOverlay() {
	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center bg-bg/85 backdrop-blur-sm">
			<div className="flex flex-col items-center gap-3 px-8 py-6 rounded-[12px] bg-surface border border-border">
				<div className="size-10 rounded-full border-2 border-text-muted border-t-accent animate-spin" />
				<span className="text-[14px] tracking-[-0.13px] text-text">Syncing…</span>
			</div>
		</div>
	)
}

function IconButton({
	icon,
	onClick,
	label,
}: {
	icon: React.ReactNode
	onClick: () => void
	label: string
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			aria-label={label}
			title={label}
			className="size-9 inline-flex items-center justify-center rounded-[6px] hover:bg-surface-light transition-colors text-text"
		>
			{icon}
		</button>
	)
}

export function showSyncPrompt(items: ServerOnlyItem[]): void {
	const fn = (window as Window & { __nutshellShowSync?: (items: ServerOnlyItem[]) => void })
		.__nutshellShowSync
	if (fn) fn(items)
}

function runAutoSync(items: ServerOnlyItem[]): void {
	const fn = (window as Window & { __nutshellAutoSync?: (items: ServerOnlyItem[]) => void })
		.__nutshellAutoSync
	if (fn) fn(items)
}

export async function runReconcile(): Promise<void> {
	if (!getActiveServer()) return
	const localItems = loadItems()
	const result = await reconcileWithServer(localItems)
	if (result.skipped) return
	console.info(
		`[reconcile] uploaded=${result.uploaded} failed=${result.failed} server-only=${result.serverOnly.length}`,
	)
	if (result.serverOnly.length === 0) return
	const items = result.serverOnly.map((s) => ({ id: s.id, title: s.title }))
	if (getAutoSync()) {
		// Silent auto-sync: SyncingOverlay shows for the duration of the
		// fetch, no user prompt, no per-note discard option.
		runAutoSync(items)
	} else {
		// Manual: prompt the user with the SyncDiscardFlow modal.
		showSyncPrompt(items)
	}
}
