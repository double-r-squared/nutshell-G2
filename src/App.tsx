import { useCallback, useEffect, useState } from 'react'
import { AppShell } from 'even-toolkit/web'
import {
	IcMenuGear,
	IcMenuHome,
} from 'even-toolkit/web/icons/svg-icons'
import { NotesView } from './views/NotesView'
import { SettingsView } from './views/SettingsView'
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

// Two screens, stack-style nav. Theme toggle is permanently top-left on
// both pages. Top-right is a gear (Notes → Settings) or a home icon
// (Settings → Notes). The header is intentionally transparent and short
// so it doesn't read as a separate "bar" stacked on top of the Even Hub
// webview's own chrome.
type ViewKey = 'notes' | 'settings'

export function App({ bridgeReady }: AppProps) {
	const { glassesApp, store } = useAppCtx()
	useAppBump(store)
	const [view, setView] = useState<ViewKey>('notes')
	const [syncPrompt, setSyncPrompt] = useState<ServerOnlyItem[] | null>(null)

	// LoadingPopup error state's "see settings for more detail" link
	// writes a navigation request — consume it here to flip to Settings.
	// The relevant Recent-errors card consumes the same request to
	// expand + pulse the most recent row.
	const navRequest = useNavigationRequest()
	useEffect(() => {
		if (navRequest && view !== 'settings') setView('settings')
	}, [navRequest, view])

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

	const header = (
		<div className="px-3 pt-2 pb-1 flex items-center justify-between">
			<ThemeToggle />
			{view === 'notes' ? (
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
			)}
		</div>
	)

	return (
		<>
			<ServerUpdatingBanner />
			<AppShell header={header}>
				{view === 'notes' ? (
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
