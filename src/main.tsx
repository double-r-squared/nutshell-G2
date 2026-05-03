import './theme.css'
import './style.css'
import { createRoot } from 'react-dom/client'
import { StrictMode } from 'react'
import { waitForEvenAppBridge } from '@evenrealities/even_hub_sdk'
import { App, runReconcile } from './App'
import { AppProvider } from './state/AppContext'
import { createAppStore } from './state/store'
import { GlassesApp, type AppState } from './UI/controller'
import { HeadGesturesController } from './UI/head-gestures'
import { errorDetail, friendlyMessage } from './client/errors'
import { classifyIngestError } from './state/error-routing'
import {
	consumeRecent,
	loadItems,
	setStoreMutationHooks,
} from './store'
import { hydratePersistence, flushPersistence } from './persistence'
import { loadDocServers } from './client/doc-registry'
import {
	connectServer,
	getSessionState,
	setIngestProgressHandler,
	setUrlEventHandler,
} from './client/doc-session'
import { persistNote } from './client/notes-sync'
import { ingestLink } from './data-stream/from-link'
import { setIngestStatus } from './state/ingest-status'
import { initServerUpdatingFromPersistence } from './state/server-updating'

const root = createRoot(document.getElementById('app')!)

async function main() {
	const bridge = await waitForEvenAppBridge()
	await hydratePersistence(bridge)

	// Adapter for even-toolkit's GlassBridgeSource (used by useNutshellSTT).
	// The toolkit looks for window.__evenBridge with shape:
	//   { rawBridge: { audioControl(open) }, onEvent(cb) }
	// EvenAppBridge from @evenrealities/even_hub_sdk exposes audioControl
	// directly + onEvenHubEvent for the listener — we shim into the
	// expected shape so STT capture works without rewriting the audio
	// path. Install before React mounts so the hook can grab it on first
	// render.
	;(window as unknown as { __evenBridge: unknown }).__evenBridge = {
		rawBridge: {
			audioControl: (open: boolean) => bridge.audioControl(open),
		},
		onEvent: (cb: (event: unknown) => void) => bridge.onEvenHubEvent(cb as never),
	}

	// Pull the server-updating singleton's persisted state into memory.
	// Has to run AFTER hydratePersistence (cache is empty before that)
	// and BEFORE React mounts (so the banner shows immediately if we
	// reopened mid-update). Drops to banner-only mode automatically per
	// the singleton's reopen rule.
	initServerUpdatingFromPersistence()

	// Wire mutation hooks before we touch any store APIs so the very first
	// addItem (e.g. a sync downloading remote notes) propagates upstream.
	setStoreMutationHooks({
		onItemUpserted: (item) => void persistNote(item),
	})

	const items = loadItems()
	const recentId = consumeRecent()
	const recentIdx = recentId ? items.findIndex((it) => it.id === recentId) : -1

	const state: AppState = {
		// Default entry point is the blank-overlay menu ([time | chat |
		// notes]). The underlying screen is 'notes' (the recents list)
		// so a tap on the restore area lands there. Browser-extension
		// push (recentId) bypasses the menu and jumps straight into the
		// article's overview, which is the "I clicked a link, take me
		// to it" intent.
		screen: recentIdx >= 0 ? 'overview' : 'notes',
		items,
		itemIndex: recentIdx >= 0 ? recentIdx : 0,
		sectionIndex: 0,
		readingPageIndex: 0,
		qaIndex: 0,
		docListItems: [],
		docListIndex: 0,
		busy: null,
		uiHidden: recentIdx < 0,
	}

	const store = createAppStore(state)
	const glassesApp = new GlassesApp(bridge, state)
	await glassesApp.start()

	// Reconnect the saved Nutshell server. The connect callback nudges the
	// React tree (via store.bump) and triggers a one-shot reconcile — same
	// behavior as the legacy main.ts, just routed through the store + App.
	const reconciledSessions = new Set<string>()
	function makeConnectCallback(serverId: string) {
		return () => {
			store.bump()
			void glassesApp.onDocUpdate()
			const sess = getSessionState(serverId)
			if (sess?.status === 'connected' && !reconciledSessions.has(serverId)) {
				reconciledSessions.add(serverId)
				void runReconcile()
			}
			if (sess?.status !== 'connected') {
				reconciledSessions.delete(serverId)
			}
		}
	}
	for (const entry of loadDocServers()) {
		void connectServer(entry, makeConnectCallback(entry.id))
	}

	// URL events arrive from the Nutshell browser extension via the local
	// server's WebSocket. Run the URL through the existing article-ingest
	// pipeline and refresh state so the new note appears at the top.
	setUrlEventHandler(async ({ url, title, preferLocalLlm }) => {
		const label = title || url
		console.info(`[url-event] ingesting ${label}`)
		// Drive the same IngestStatus slot the user-typed URL path uses so
		// the loading hero shows up while the extension-relayed URL is
		// being processed. Without this the user sees nothing happen on
		// the phone for the 5-10 seconds inference takes.
		setIngestStatus({ kind: 'loading' })
		try {
			const result = await ingestLink(url, {
				onProviderSelected: (p) => void glassesApp.setBusy(p),
				onStatus: (msg) => console.info(`[url-event] ${msg}`),
				preferLocalLlm,
			})
			console.info(
				`[url-event] ingested: ${result.item.title}${preferLocalLlm ? ' (prefer-local)' : ''}${result.viaJinaFallback ? ' (jina fallback)' : ''}`,
			)
			await flushPersistence()
			state.items = loadItems()
			state.itemIndex = 0
			state.onChange?.()
			await glassesApp.refreshItems(state.items)
			if (result.viaJinaFallback) {
				setIngestStatus({
					kind: 'warning',
					title: result.item.title,
					message: 'Served from Jina · LLM failed',
					detail: errorDetail(result.llmError) ?? {
						message: friendlyMessage(result.llmError),
					},
				})
			} else {
				setIngestStatus({ kind: 'success', title: result.item.title })
			}
		} catch (err) {
			console.error(
				`[url-event] ingestLink failed: ${err instanceof Error ? err.message : String(err)} (${friendlyMessage(err)})`,
			)
			setIngestStatus({ kind: 'error', ...classifyIngestError(err) })
		} finally {
			await glassesApp.clearBusy()
		}
	})

	// Cross-client ingest-progress events from the server's WS broadcast.
	// Browser extensions running their own ingest pipeline POST to the
	// server's /broadcast-status endpoint, the server fans the event out,
	// and we surface it in the same IngestStatus slot the local URL/file
	// paths drive — with `source: 'extension'` so the loading hero reads
	// "extension: rummaging…" instead of just "rummaging…". Lets the user
	// see what the extension is doing without notes magically appearing.
	setIngestProgressHandler(({ kind, source, label, message }) => {
		if (kind === 'idle') {
			setIngestStatus({ kind: 'idle' })
			return
		}
		if (kind === 'loading') {
			setIngestStatus({ kind: 'loading', source, label })
			return
		}
		if (kind === 'success') {
			setIngestStatus({
				kind: 'success',
				title: label ?? message ?? 'Done',
				source,
			})
			return
		}
		if (kind === 'warning') {
			setIngestStatus({
				kind: 'warning',
				title: label ?? 'Done',
				message: message ?? 'Warning',
				source,
			})
			return
		}
		// 'error'
		setIngestStatus({
			kind: 'error',
			message: message ?? 'Extension reported an error',
			source,
		})
	})

	// Head gestures controller. Calibration UI lives in SettingsView; here
	// we just wire the always-on tilt-to-Ask / look-down-to-QA behavior.
	const headGestures = new HeadGesturesController(bridge, {
		onTilt: (e) =>
			console.info(`[head-gesture] tilt ${e.deg.toFixed(1)}° dir=${e.direction ?? 'generic'}`),
		onLookUp: () => {
			console.info('[head-gesture] LOOK UP fired')
			if (state.screen !== 'reading') return
			void glassesApp.enterAsk()
		},
		onLookDown: () => {
			console.info('[head-gesture] LOOK DOWN fired')
			if (state.screen !== 'reading') return
			void glassesApp.enterQaBank()
		},
		onCalibrated: (n) =>
			console.info(
				`[head-gesture] neutral captured x=${n.x.toFixed(3)} y=${n.y.toFixed(3)} z=${n.z.toFixed(3)}`,
			),
	})
	await headGestures.hydrateFromPersistence()

	// Gate the IMU stream by the reading screen. Layered on top of the
	// existing onChange so the React store also fires.
	const previousOnChange = state.onChange
	state.onChange = () => {
		previousOnChange?.()
		void headGestures.setActive(state.screen === 'reading')
	}
	await headGestures.setActive(state.screen === 'reading')

	// Hand off to React.
	root.render(
		<StrictMode>
			<AppProvider value={{ bridge, glassesApp, headGestures, store }}>
				<App bridgeReady />
			</AppProvider>
		</StrictMode>,
	)

	// Initial render of the legacy listeners so anything that reads state on
	// mount sees the live values.
	state.onChange?.()
}

main().catch((err) => {
	console.error('[main] startup failed', err)
	root.render(
		<div style={{ padding: 24, color: 'var(--color-negative)' }}>
			<strong>Startup failed.</strong>{' '}
			{err instanceof Error ? err.message : String(err)}
		</div>,
	)
})
