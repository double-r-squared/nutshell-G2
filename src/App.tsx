import { useCallback, useEffect, useState } from 'react'
import { AppShell, SegmentedControl } from 'even-toolkit/web'
import {
	IcMenuGear,
	IcMenuHome,
} from 'even-toolkit/web/icons/svg-icons'
import { NotesView } from './views/NotesView'
import { ChatView } from './views/ChatView'
import { SettingsView } from './views/SettingsView'
import { getItem, setItem } from './persistence'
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
	reconcileWithServer,
} from './client/notes-sync'
import { getActiveServer } from './client/doc-session'

interface AppProps {
	bridgeReady: boolean
}

// Two-axis nav:
//   tab:   'chat' | 'notes'  — top-level segmented toggle in the header
//   view:  'notes' | 'settings'  — sub-screen WITHIN the notes tab,
//          reached via the gear. Chat tab manages its own internal nav
//          (sessions list ↔ chat detail) inside ChatView.
//
// The chat/notes tab choice persists across launches. The notes/settings
// sub-screen does NOT persist — first-mount of the notes tab always
// lands on NotesView.
type ViewKey = 'notes' | 'settings'
type TabKey = 'chat' | 'notes'

const TAB_KEY = 'nutshell:tab'

function readTab(): TabKey {
	const raw = getItem(TAB_KEY)
	return raw === 'chat' ? 'chat' : 'notes'
}

export function App({ bridgeReady }: AppProps) {
	const { glassesApp, store } = useAppCtx()
	useAppBump(store)
	const [tab, setTabState] = useState<TabKey>(() => readTab())
	const [view, setView] = useState<ViewKey>('notes')
	const [syncPrompt, setSyncPrompt] = useState<ServerOnlyItem[] | null>(null)

	const setTab = useCallback((next: TabKey) => {
		setTabState(next)
		setItem(TAB_KEY, next)
	}, [])

	// LoadingPopup error state's "see settings for more detail" link
	// writes a navigation request — consume it here to flip back to the
	// notes tab AND its settings sub-view. The relevant Recent-errors
	// card consumes the same request to expand + pulse the most recent
	// row.
	const navRequest = useNavigationRequest()
	useEffect(() => {
		if (!navRequest) return
		if (tab !== 'notes') setTab('notes')
		if (view !== 'settings') setView('settings')
	}, [navRequest, tab, view, setTab])

	useEffect(() => {
		;(window as Window & { __nutshellShowSync?: (items: ServerOnlyItem[]) => void }).__nutshellShowSync =
			(items) => setSyncPrompt(items)
		return () => {
			delete (window as Window & { __nutshellShowSync?: (items: ServerOnlyItem[]) => void })
				.__nutshellShowSync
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

	const onDiscard = useCallback(async (items: ServerOnlyItem[]) => {
		for (const s of items) {
			await deleteNoteRemote(s.id)
		}
		console.info(`[reconcile] discarded ${items.length} server-only notes`)
	}, [])

	const showGear = tab === 'notes'

	const header = (
		<div className="px-3 pt-2 pb-1 flex items-center gap-2">
			<ThemeToggle />
			<div className="flex-1 flex justify-center">
				<SegmentedControl
					size="small"
					options={[
						{ value: 'chat', label: 'chat' },
						{ value: 'notes', label: 'notes' },
					]}
					value={tab}
					onValueChange={(v) => setTab(v as TabKey)}
				/>
			</div>
			{showGear ? (
				view === 'notes' ? (
					<IconButton
						label="Settings"
						onClick={() => setView('settings')}
						icon={<IcMenuGear width={22} height={22} />}
					/>
				) : (
					<IconButton
						label="Home"
						onClick={() => setView('notes')}
						icon={<IcMenuHome width={22} height={22} />}
					/>
				)
			) : (
				<div className="size-9" />
			)}
		</div>
	)

	return (
		<>
			<ServerUpdatingBanner />
			<AppShell header={header}>
				{tab === 'chat' ? (
					<ChatView />
				) : view === 'notes' ? (
					<NotesView />
				) : (
					<SettingsView bridgeReady={bridgeReady} />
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
		</>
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

export async function runReconcile(): Promise<void> {
	if (!getActiveServer()) return
	const localItems = loadItems()
	const result = await reconcileWithServer(localItems)
	if (result.skipped) return
	console.info(
		`[reconcile] uploaded=${result.uploaded} failed=${result.failed} server-only=${result.serverOnly.length}`,
	)
	if (result.serverOnly.length === 0) return
	showSyncPrompt(result.serverOnly.map((s) => ({ id: s.id, title: s.title })))
}
