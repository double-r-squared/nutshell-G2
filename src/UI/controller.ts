import {
	EvenAppBridge,
	CreateStartUpPageContainer,
	RebuildPageContainer,
	ListContainerProperty,
	List_ItemEvent,
	Sys_ItemEvent,
	TextContainerProperty,
	TextContainerUpgrade,
	Text_ItemEvent,
	OsEventTypeList,
} from '@evenrealities/even_hub_sdk'
import type { FileEntry, Item } from '../types'
import {
	askAboutDocument,
	concatPcm,
	normalizePcmChunk,
	rewriteQuestionTitle,
} from '../client/ask'
import { friendlyMessage } from '../client/errors'
import {
	appendPendingQA,
	loadItems,
	markActive,
	patchQA,
} from '../store'
import { buildDocList, type DocListEntry } from '../client/doc-list'
import { loadDocServers } from '../client/doc-registry'
import {
	fetchFileContent,
	getCachedDocItem,
	isDocItem,
	isStubItem,
	makeStubItem,
	getAllSessionStates,
	getSessionState,
	getProjectFiles,
	listAllProjects,
	type DocSessionState,
	type ProjectSummary,
} from '../client/doc-session'
import { byteLength, truncBytes, trunc, sanitize } from './text-utils'
import {
	ASK_ANSWER_BYTES,
	ASK_MIN_RECORDING_MS,
	ASK_TEXT_ID,
	BLANK_ID,
	BUSY_ID,
	BUSY_TICK_MS,
	CHAT_HISTORY_ID,
	CHAT_INPUT_ID,
	H,
	ITEM_NAME_MAX,
	OVW_NAV_ID,
	OVW_PREVIEW_ID,
	READ_TEXT_ID,
	STARTUP_READING_BYTES,
	W,
} from './constants'
import { getChatInputHeight, getPreviewChars } from '../client/glasses-layout'
import { busyIndicator, glyphFor, type BusyProvider, type BusyState } from './busy-indicator'
import { homeList, homeListLabels, homeTitle } from './recent-view'
import {
	overviewNav,
	overviewNavText,
	overviewPreview,
	overviewSectionLabels,
	previewText,
} from './long-form-view'
import {
	fullDocumentText,
	readingBackground,
	readingContainer,
	readingPage,
} from './full-text-view'
import { askContainer, askText } from './ask-view'
import {
	findQa,
	qaBankLabels,
	qaBankList,
	qaDetailContainer,
	qaDetailText,
} from './qa-view'
import { QA_DETAIL_BYTES } from './constants'
import { modeMenuList, modeMenuTitle, modeMenuLabels, MODE_MENU_DOC } from './mode-menu-view'
import { remoteList, remoteListTitle, remoteListLabels } from './remote-list-view'
import {
	docHomeList,
	docHomeTitle,
	docHomeLabels,
} from './doc-home-view'
import { folderLabel } from '../client/doc-list'

export type Screen =
	| 'home'
	| 'overview'
	| 'reading'
	| 'ask'
	| 'qa-bank'
	| 'qa-detail'
	| 'mode-menu'
	| 'remote-list'
	| 'doc-home'
	| 'chat'

type AskPhase = 'recording' | 'thinking' | 'answer' | 'error'

export interface AppState {
	screen: Screen
	items: Item[]
	itemIndex: number
	sectionIndex: number
	readingPageIndex: number
	qaIndex: number
	qaId?: string
	askPhase?: AskPhase
	askAnswer?: string
	askError?: string
	lastCall?: string
	// Doc server navigation
	docServerId?: string
	docProjectId?: string
	docFolderId?: string
	docListItems: DocListEntry[]
	docListIndex: number
	docItem?: Item
	// Top-right in-flight indicator. Present while an LLM or ingest call is
	// in flight; null when idle. See `busy-indicator.ts`.
	busy?: BusyState | null
	// Soft-hide flag — the user tapped "hide UI" on home or double-tapped
	// the root menu. The full screen + index state is preserved; while
	// this is on we render a minimal status bar (clock + battery) and a
	// big empty tap target instead. Cleared by a tap, which re-renders
	// whatever screen the user came from. Not persisted across launches.
	uiHidden?: boolean
	// Latest batteryLevel from the SDK's onDeviceStatusChanged. Used by
	// pushBlank to render the corner battery readout. Undefined when the
	// SDK hasn't reported one yet.
	batteryLevel?: number
	// Chat tab — phone-side echoes from the /chat/keys WS feed into
	// these so the glasses can render a prompt-history pane + a live
	// input region without owning a WS connection of its own.
	chatTitle?: string
	chatHistoryPrompts?: string[]
	chatDisplayedInput?: string
	onChange?: () => void
}

export class GlassesApp {
	private bridge: EvenAppBridge
	private state: AppState
	private started = false
	private rendering = false
	private activeContainerName:
		| 'home'
		| 'sections'
		| 'reading'
		| 'preview'
		| 'ask'
		| 'qa-bank'
		| 'qa-detail'
		| 'mode-menu'
		| 'remote-list'
		| 'doc-home'
		| 'blank'
		| 'chat'
		| null = null
	private audioBuffer: Uint8Array[] = []
	private askInFlight = false
	private micActive = false
	private askRecordingStartedAt = 0
	private busyTickHandle: ReturnType<typeof setInterval> | null = null

	constructor(bridge: EvenAppBridge, state: AppState) {
		this.bridge = bridge
		this.state = state
	}

	async start() {
		this.bridge.onEvenHubEvent((evt) => {
			if (evt.listEvent) {
				this.logEvent('list', evt.listEvent)
				const idx = this.normalizeListIndex(evt.listEvent)
				this.handleList(
					this.normalizeListEventType(evt.listEvent),
					idx,
					evt.listEvent.containerName,
				)
			} else if (evt.textEvent) {
				this.logEvent('text', evt.textEvent)
				this.handleText(
					this.normalizeTextEventType(evt.textEvent),
					evt.textEvent.containerName,
				)
			} else if (evt.sysEvent) {
				this.logEvent('sys', evt.sysEvent)
				this.handleSystem(evt.sysEvent)
			} else if (evt.audioEvent) {
				this.handleAudio(evt.audioEvent.audioPcm)
			}
		})
		// Track battery level from the SDK so the soft-hide screen can
		// surface a "glasses are alive" status bar. The SDK fires this
		// callback whenever device telemetry changes; we just keep the
		// latest value cached on state.
		this.bridge.onDeviceStatusChanged((status) => {
			if (typeof status.batteryLevel === 'number') {
				this.state.batteryLevel = status.batteryLevel
				if (this.state.uiHidden) {
					void this.pushBlank()
				}
			}
		})
		await this.renderCurrent()
	}

	private notify() {
		this.state.onChange?.()
	}

	// Returns the currently active item — doc item takes priority over notes list.
	private currentItem(): Item | undefined {
		return this.state.docItem ?? this.state.items[this.state.itemIndex]
	}

	private async renderCurrent() {
		// Soft-hide takes precedence over the screen state. The screen field
		// itself is preserved so the next handleBlank tap can re-render
		// exactly where the user left off.
		if (this.state.uiHidden) {
			await this.pushBlank()
			return
		}
		if (this.state.screen === 'home') await this.pushHome()
		else if (this.state.screen === 'overview') await this.pushOverview()
		else if (this.state.screen === 'ask') await this.pushAsk()
		else if (this.state.screen === 'qa-bank') await this.pushQaBankList()
		else if (this.state.screen === 'qa-detail') await this.pushQaDetail()
		else if (this.state.screen === 'mode-menu') await this.pushModeMenu()
		else if (this.state.screen === 'remote-list') await this.pushRemoteList()
		else if (this.state.screen === 'doc-home') await this.pushDocHome()
		else if (this.state.screen === 'chat') await this.pushChat()
		else await this.pushReading()
		this.notify()
	}

	// Flat list of projects across every connected server. One row per project
	// is appended to the home list.
	private homeProjects(): ProjectSummary[] {
		return listAllProjects()
	}

	private homeProjectLabels(): string[] {
		return this.homeProjects().map((p) => {
			const suffix = `  (${p.fileCount})`
			const name = trunc(sanitize(p.name), ITEM_NAME_MAX - suffix.length - 4)
			return `📡 ${name}${suffix}`
		})
	}

	private async pushHome(resetFocus = false) {
		if (this.rendering) return false
		this.rendering = true
		if (resetFocus) this.state.itemIndex = 0
		const title = homeTitle()
		const serverLabels = this.homeProjectLabels()
		const list = homeList(this.state.items, serverLabels)
		try {
			const ok = await this.renderPage('home', {
				containerTotalNum: 2,
				textObject: [title],
				listObject: [list],
			})
			if (!ok) return false
			this.state.screen = 'home'
			this.state.docItem = undefined
			this.activeContainerName = 'home'
			return true
		} finally {
			this.rendering = false
		}
	}

	private async pushOverview() {
		const item = this.currentItem()
		if (!item) return this.pushHome()
		if (this.rendering) return false
		this.rendering = true
		const nav = overviewNav(item, this.state.sectionIndex)
		const preview = overviewPreview(item, this.state.sectionIndex)
		try {
			const ok = await this.renderPage('overview', {
				containerTotalNum: 2,
				textObject: [nav, preview],
			})
			if (!ok) return false
			this.state.screen = 'overview'
			this.activeContainerName = 'preview'
			return true
		} finally {
			this.rendering = false
		}
	}

	// Soft-hide surface — minimal status row with the current time and
	// battery percentage so the user can tell the glasses aren't
	// powered off, plus a full-screen tap target that captures the
	// restore tap. The screen field underneath isn't touched so
	// renderCurrent() picks back up at the exact spot the user left
	// off when uiHidden flips false.
	private async pushBlank() {
		if (this.rendering) return false
		this.rendering = true
		const status = formatBlankStatus(this.state.batteryLevel)
		const statusBar = new TextContainerProperty({
			xPosition: 0,
			yPosition: 0,
			width: W,
			height: 40,
			borderWidth: 0,
			borderColor: 0,
			borderRadius: 0,
			paddingLength: 12,
			containerID: BLANK_ID,
			containerName: 'blank-status',
			isEventCapture: 0,
			content: status,
		})
		const tap = new TextContainerProperty({
			xPosition: 0,
			yPosition: 40,
			width: W,
			height: H - 40,
			borderWidth: 0,
			borderColor: 0,
			borderRadius: 0,
			paddingLength: 0,
			containerID: BLANK_ID + 100,
			containerName: 'blank',
			isEventCapture: 1,
			content: '',
		})
		try {
			const ok = await this.renderPage('home', {
				containerTotalNum: 2,
				textObject: [statusBar, tap],
			})
			if (!ok) return false
			this.activeContainerName = 'blank'
			this.startBlankTick()
			return true
		} finally {
			this.rendering = false
		}
	}

	// While the soft-hide surface is up, re-push it once a minute so the
	// clock stays current. Auto-stops when uiHidden flips false.
	private blankTickHandle: ReturnType<typeof setInterval> | null = null

	private startBlankTick() {
		if (this.blankTickHandle != null) return
		this.blankTickHandle = setInterval(() => {
			if (!this.state.uiHidden) {
				this.stopBlankTick()
				return
			}
			void this.pushBlank()
		}, 30_000)
	}

	private stopBlankTick() {
		if (this.blankTickHandle != null) {
			clearInterval(this.blankTickHandle)
			this.blankTickHandle = null
		}
	}

	// ── Chat screen ────────────────────────────────────────────────────────────
	//
	// Two regions stacked vertically — together they fill the full
	// screen, no title bar:
	//   chat text (flex)                    — running conversation
	//   input region (chat-input-height)    — live keystroke echo from
	//                                         the phone's WS feed,
	//                                         bordered so it reads as
	//                                         the active input area
	//
	// Layout responds to the `chat-input-height` setting on the phone —
	// changing the slider re-pushes the screen with new region sizes.
	// Doesn't own the WS — phone-side `useChatKeys` does the I/O and
	// forwards the echoed text via updateChatInput().

	private async pushChat() {
		if (this.rendering) return false
		this.rendering = true
		const inputHeight = getChatInputHeight()
		const historyHeight = Math.max(40, H - inputHeight)
		const inputTop = H - inputHeight
		const historyText = formatChatHistory(this.state.chatHistoryPrompts ?? [])
		const inputText = this.state.chatDisplayedInput ?? ''
		const history = new TextContainerProperty({
			xPosition: 0,
			yPosition: 0,
			width: W,
			height: historyHeight,
			borderWidth: 0,
			borderColor: 0,
			borderRadius: 0,
			paddingLength: 6,
			containerID: CHAT_HISTORY_ID,
			containerName: 'chat-history',
			isEventCapture: 1,
			content: historyText || '(no messages yet — type on the phone)',
		})
		const input = new TextContainerProperty({
			xPosition: 0,
			yPosition: inputTop,
			width: W,
			height: inputHeight,
			borderWidth: 1,
			borderColor: 8,
			borderRadius: 8,
			paddingLength: 6,
			containerID: CHAT_INPUT_ID,
			containerName: 'chat',
			isEventCapture: 1,
			content: inputText || ' ',
		})
		try {
			const ok = await this.renderPage('chat', {
				containerTotalNum: 2,
				textObject: [history, input],
			})
			if (!ok) return false
			this.state.screen = 'chat'
			this.activeContainerName = 'chat'
			return true
		} finally {
			this.rendering = false
		}
	}

	// Phone-side controller flips the glasses to the chat screen and
	// seeds the title + history. The phone's useChatKeys hook then
	// streams keystroke echoes via updateChatInput() and full session
	// snapshots (after a commit) via setChatHistory().
	async enterChat(opts: {
		title: string
		historyPrompts: string[]
	}): Promise<void> {
		this.state.chatTitle = opts.title
		this.state.chatHistoryPrompts = opts.historyPrompts
		this.state.chatDisplayedInput = ''
		await this.pushChat()
		this.notify()
	}

	// Live update of the input region's text. Avoids re-pushing the
	// whole screen — only the input container's content changes.
	async updateChatInput(text: string): Promise<void> {
		if (this.state.screen !== 'chat') return
		this.state.chatDisplayedInput = text
		const content = text || ' '
		try {
			await this.bridge.textContainerUpgrade(
				new TextContainerUpgrade({
					containerID: CHAT_INPUT_ID,
					containerName: 'chat',
					contentOffset: 0,
					contentLength: content.length,
					content,
				}),
			)
		} catch (err) {
			console.warn(`[chat] input upgrade failed: ${err instanceof Error ? err.message : err}`)
		}
	}

	// Re-seed the history pane (after a commit). Cheap full re-push
	// — committing happens at human pace, not 60 fps.
	async setChatHistory(prompts: string[]): Promise<void> {
		this.state.chatHistoryPrompts = prompts
		if (this.state.screen === 'chat') {
			await this.pushChat()
			this.notify()
		}
	}

	// Glasses tap on the input region exits chat back to home. v1
	// vocabulary is intentionally minimal — typing happens on the
	// phone, glasses just display.
	private handleChatInput(et: OsEventTypeList) {
		if (et === OsEventTypeList.CLICK_EVENT || et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			this.state.chatTitle = undefined
			this.state.chatHistoryPrompts = undefined
			this.state.chatDisplayedInput = undefined
			void this.pushHome(true).then(() => this.notify())
		}
	}

	private async pushReading() {
		const item = this.currentItem()
		if (!item) return this.pushHome()
		if (this.rendering) {
			this.state.lastCall = 'pushReading blocked: render in progress'
			this.notify()
			return false
		}
		this.rendering = true
		const page = readingPage(
			item,
			this.state.sectionIndex,
			this.state.readingPageIndex,
		)
		this.state.readingPageIndex = page.pageIndex
		const startupText = truncBytes(page.content, STARTUP_READING_BYTES)
		const text = readingContainer(startupText)
		try {
			const ok = await this.renderPage('reading', {
				containerTotalNum: 1,
				textObject: [text],
			})
			if (!ok) {
				this.state.lastCall = 'pushReading failed: renderPage(reading)'
				this.notify()
				return false
			}
			this.state.screen = 'reading'
			this.activeContainerName = 'reading'
			const upgraded = await this.updateReadingSelection(
				item,
				this.state.readingPageIndex,
				false,
			)
			if (!upgraded) {
				this.notify()
				return false
			}
			return true
		} finally {
			this.rendering = false
		}
	}

	private async pushAsk() {
		const item = this.currentItem()
		if (!item) return this.pushHome()
		if (this.rendering) return false
		this.rendering = true
		const page = readingPage(
			item,
			this.state.sectionIndex,
			this.state.readingPageIndex,
		)
		const readingText = truncBytes(page.content, STARTUP_READING_BYTES)
		const half = Math.floor(H / 2)
		const background = readingBackground(readingText, half, half)
		const overlayText = truncBytes(askText(this.state), ASK_ANSWER_BYTES)
		const overlay = askContainer(overlayText)
		try {
			const ok = await this.renderPage('ask', {
				containerTotalNum: 2,
				textObject: [background, overlay],
			})
			if (!ok) return false
			this.state.screen = 'ask'
			this.activeContainerName = 'ask'
			return true
		} finally {
			this.rendering = false
		}
	}

	private async updateAskText() {
		const text = truncBytes(askText(this.state), ASK_ANSWER_BYTES)
		const ok = await this.bridge.textContainerUpgrade(
			new TextContainerUpgrade({
				containerID: ASK_TEXT_ID,
				containerName: 'ask',
				contentOffset: 0,
				contentLength: byteLength(text),
				content: text,
			}),
		)
		this.state.lastCall = `textContainerUpgrade(ask) → ${ok}`
		if (!ok && !this.rendering) {
			await this.pushAsk()
		} else {
			this.notify()
		}
		return ok
	}

	async enterAsk() {
		if (this.state.screen === 'ask') return
		this.audioBuffer = []
		this.askRecordingStartedAt = Date.now()
		this.state.askPhase = 'recording'
		this.state.askAnswer = undefined
		this.state.askError = undefined
		const ok = await this.pushAsk()
		if (!ok) return
		this.notify()
		try {
			const started = await this.bridge.audioControl(true)
			this.micActive = !!started
			this.state.lastCall = `audioControl(true) → ${started}`
			if (!started) {
				this.state.askPhase = 'error'
				this.state.askError = 'mic failed to start'
				await this.updateAskText()
			}
		} catch (err) {
			this.micActive = false
			this.state.askPhase = 'error'
			this.state.askError =
				err instanceof Error ? err.message : String(err)
			await this.updateAskText()
		}
	}

	private handleAskInput(et: OsEventTypeList) {
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			void this.exitAsk()
			return
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			if (this.state.askPhase === 'recording') {
				const elapsed = Date.now() - this.askRecordingStartedAt
				if (elapsed < ASK_MIN_RECORDING_MS) return
				void this.stopAndSendAsk()
			}
			return
		}
	}

	private async stopMic() {
		if (!this.micActive) return
		try {
			await this.bridge.audioControl(false)
		} catch {}
		this.micActive = false
	}

	private async stopAndSendAsk() {
		if (this.askInFlight) return
		const item = this.currentItem()
		if (!item) return
		this.askInFlight = true
		this.state.askPhase = 'thinking'
		const qaId = `qa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
		appendPendingQA(item.id, qaId)
		this.syncItemFromStore(item.id)
		await this.updateAskText()
		await this.stopMic()
		const pcm = concatPcm(this.audioBuffer)
		this.audioBuffer = []
		try {
			const { question, answer } = await askAboutDocument(
				pcm,
				item.title,
				fullDocumentText(item),
			)
			this.state.askPhase = 'answer'
			this.state.askAnswer = answer
			patchQA(item.id, qaId, { question, answer })
			this.syncItemFromStore(item.id)
			await this.updateAskText()
			void this.finalizeQaTitle(item.id, qaId, question, answer)
		} catch (err) {
			const friendly = friendlyMessage(err)
			if (err instanceof Error) {
				console.warn('[ask] failed:', err)
			}
			this.state.askPhase = 'error'
			this.state.askError = friendly
			patchQA(item.id, qaId, {
				title: `ERROR: ${friendly}`,
				answer: friendly,
				status: 'ready',
				transient: true,
			})
			this.syncItemFromStore(item.id)
			await this.updateAskText()
		} finally {
			this.askInFlight = false
		}
	}

	private async finalizeQaTitle(
		itemId: string,
		qaId: string,
		question: string,
		answer: string,
	) {
		let title = 'Question'
		try {
			title = await rewriteQuestionTitle(question, answer)
		} catch {}
		patchQA(itemId, qaId, { title, status: 'ready' })
		this.syncItemFromStore(itemId)
	}

	private syncItemFromStore(itemId: string) {
		// Doc items live in session cache, not localStorage — skip store reload.
		if (isDocItem(itemId)) {
			if (this.state.screen === 'qa-bank') void this.pushQaBankList()
			else if (this.state.screen === 'qa-detail') void this.pushQaDetail()
			this.notify()
			return
		}
		const fresh = loadItems()
		this.state.items = fresh
		const idx = fresh.findIndex((it) => it.id === itemId)
		if (idx >= 0) this.state.itemIndex = idx
		if (this.state.screen === 'qa-bank') void this.pushQaBankList()
		else if (this.state.screen === 'qa-detail') void this.pushQaDetail()
		this.notify()
	}

	private async exitAsk() {
		await this.stopMic()
		this.audioBuffer = []
		this.state.askPhase = undefined
		this.state.askAnswer = undefined
		this.state.askError = undefined
		await this.pushReading()
		this.notify()
	}

	private async pushQaBankList() {
		const item = this.currentItem()
		if (!item) return this.pushHome()
		if (this.rendering) return false
		this.rendering = true
		const qas = item.qas ?? []
		const maxIndex = Math.max(0, qas.length - 1)
		this.state.qaIndex = Math.min(Math.max(this.state.qaIndex, 0), maxIndex)
		const page = readingPage(
			item,
			this.state.sectionIndex,
			this.state.readingPageIndex,
		)
		const readingText = truncBytes(page.content, STARTUP_READING_BYTES)
		const half = Math.floor(H / 2)
		const background = readingBackground(readingText, half, 0)
		const list = qaBankList(item)
		try {
			const ok = await this.renderPage('qa-bank', {
				containerTotalNum: 2,
				textObject: [background],
				listObject: [list],
			})
			if (!ok) return false
			this.state.screen = 'qa-bank'
			this.activeContainerName = 'qa-bank'
			return true
		} finally {
			this.rendering = false
		}
	}

	private async pushQaDetail() {
		const item = this.currentItem()
		if (!item) return this.pushHome()
		const qa = findQa(item, this.state.qaId)
		if (!qa) return this.pushQaBankList()
		if (this.rendering) return false
		this.rendering = true
		const text = truncBytes(qaDetailText(qa), QA_DETAIL_BYTES)
		const container = qaDetailContainer(text)
		try {
			const ok = await this.renderPage('qa-detail', {
				containerTotalNum: 1,
				textObject: [container],
			})
			if (!ok) return false
			this.state.screen = 'qa-detail'
			this.activeContainerName = 'qa-detail'
			return true
		} finally {
			this.rendering = false
		}
	}

	async enterQaBank() {
		const item = this.currentItem()
		if (!item) return
		this.state.qaIndex = 0
		await this.pushQaBankList()
		this.notify()
	}

	private async enterQaDetail(qaId: string) {
		this.state.qaId = qaId
		await this.pushQaDetail()
		this.notify()
	}

	private async exitQaBank() {
		this.state.qaIndex = 0
		await this.pushReading()
		this.notify()
	}

	private async exitQaDetail() {
		this.state.qaId = undefined
		await this.pushQaBankList()
		this.notify()
	}

	private handleQaBankList(et: OsEventTypeList, idx: number | undefined) {
		const item = this.currentItem()
		if (!item) return
		const qas = item.qas ?? []
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			void this.exitQaBank()
			return
		}
		if (qas.length === 0) return
		const nextIndex = this.resolveTargetIndex(
			et,
			idx,
			this.state.qaIndex,
			qas.length,
		)
		if (
			et === OsEventTypeList.SCROLL_TOP_EVENT ||
			et === OsEventTypeList.SCROLL_BOTTOM_EVENT
		) {
			if (nextIndex >= 0) {
				this.state.qaIndex = nextIndex
				this.notify()
			}
			return
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			if (nextIndex < 0 || !qas[nextIndex]) return
			this.state.qaIndex = nextIndex
			void this.enterQaDetail(qas[nextIndex].id)
		}
	}

	private handleQaDetailInput(et: OsEventTypeList) {
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			void this.exitQaDetail()
		}
	}

	// ── Doc server screens ─────────────────────────────────────────────────────

	private buildSessionMap(): Map<string, DocSessionState> {
		const map = new Map<string, DocSessionState>()
		for (const s of getAllSessionStates()) map.set(s.serverId, s)
		return map
	}

	private async pushModeMenu() {
		if (this.rendering) return false
		this.rendering = true
		const title = modeMenuTitle()
		const list = modeMenuList()
		try {
			const ok = await this.renderPage('mode-menu', {
				containerTotalNum: 2,
				textObject: [title],
				listObject: [list],
			})
			if (!ok) return false
			this.state.screen = 'mode-menu'
			this.activeContainerName = 'mode-menu'
			return true
		} finally {
			this.rendering = false
		}
	}

	private async pushRemoteList() {
		if (this.rendering) return false
		this.rendering = true
		const servers = loadDocServers()
		const sessionMap = this.buildSessionMap()
		const title = remoteListTitle()
		const list = remoteList(servers, sessionMap)
		try {
			const ok = await this.renderPage('remote-list', {
				containerTotalNum: 2,
				textObject: [title],
				listObject: [list],
			})
			if (!ok) return false
			this.state.screen = 'remote-list'
			this.activeContainerName = 'remote-list'
			return true
		} finally {
			this.rendering = false
		}
	}

	private async pushDocHome() {
		if (this.rendering) return false
		this.rendering = true
		const entries = this.state.docListItems
		const projectName = this.currentProjectName()
		const titleText = this.state.docFolderId
			? `${projectName} / ${folderLabel(this.state.docFolderId)}`
			: projectName
		const title = docHomeTitle(titleText)
		const list = docHomeList(entries)
		try {
			const ok = await this.renderPage('doc-home', {
				containerTotalNum: 2,
				textObject: [title],
				listObject: [list],
			})
			if (!ok) return false
			this.state.screen = 'doc-home'
			this.activeContainerName = 'doc-home'
			return true
		} finally {
			this.rendering = false
		}
	}

	private currentProjectName(): string {
		const serverId = this.state.docServerId ?? ''
		const projectId = this.state.docProjectId ?? ''
		const project = listAllProjects().find(
			(p) => p.serverId === serverId && p.projectId === projectId,
		)
		return project?.name ?? 'Docs'
	}

	private async enterDocHome(serverId: string, projectId: string, folderId?: string) {
		const session = getSessionState(serverId)
		if (!session) return
		const allFiles = getProjectFiles(serverId, projectId)
		this.state.docServerId = serverId
		this.state.docProjectId = projectId
		this.state.docFolderId = folderId
		this.state.docListIndex = 0
		const files = folderId ? allFiles.filter((f) => f.folder === folderId) : allFiles
		// folderId set = inside a scoped folder view → forceFlat. At the project
		// root we let buildDocList pick layout via heuristic (folders-only when
		// every file is in a folder; indented otherwise).
		this.state.docListItems = buildDocList(files, !!folderId)
		await this.pushDocHome()
		this.notify()
	}

	private async openDocFile(file: FileEntry) {
		const serverId = this.state.docServerId!
		const projectId = this.state.docProjectId!
		const cached = getCachedDocItem(serverId, projectId, file.id)
		const item =
			cached && !isStubItem(cached) ? cached : makeStubItem(serverId, projectId, file)
		this.state.docItem = item
		this.state.sectionIndex = 0
		this.state.readingPageIndex = 0
		await this.pushOverview()
		this.notify()

		if (!cached || isStubItem(cached)) {
			fetchFileContent(serverId, projectId, file.id)
				.then((fetched) => {
					if (!fetched) return
					if (this.state.docItem?.id !== item.id) return
					this.state.docItem = fetched
					if (this.state.screen === 'overview') {
						void this.updateOverviewSelection(fetched, this.state.sectionIndex)
					} else if (this.state.screen === 'reading') {
						void this.updateReadingSelection(fetched, this.state.readingPageIndex)
					}
				})
				.catch(() => {})
		}
	}

	private handleModeMenuList(et: OsEventTypeList, idx: number | undefined) {
		// Double-tap on the root menu hides the UI. Single-taps still
		// drill into the named branch (Local Notes / Doc Servers).
		// To go back to home from here, the user picks the Local Notes
		// row — there's no "back" from the root.
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			this.state.uiHidden = true
			void this.pushBlank().then(() => this.notify())
			return
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			const target = this.resolveIndex(idx, 0, 2)
			if (target === MODE_MENU_DOC) {
				void this.pushRemoteList().then(() => this.notify())
			} else {
				void this.pushHome(true).then(() => this.notify())
			}
		}
	}

	private handleRemoteListInput(et: OsEventTypeList, idx: number | undefined) {
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			void this.pushModeMenu().then(() => this.notify())
			return
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			const servers = loadDocServers()
			if (servers.length === 0) return
			const target = this.resolveIndex(idx, 0, servers.length)
			const server = servers[target]
			if (!server) return
			void this.enterDocHome(server.id, undefined)
		}
	}

	private handleDocHomeList(et: OsEventTypeList, idx: number | undefined) {
		const entries = this.state.docListItems
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			if (this.state.docFolderId) {
				void this.enterDocHome(this.state.docServerId!, this.state.docProjectId!, undefined)
			} else {
				void this.pushHome(true).then(() => this.notify())
			}
			return
		}
		const count = entries.length
		if (count === 0) return
		const nextIndex = this.resolveTargetIndex(
			et,
			idx,
			this.state.docListIndex,
			count,
		)
		if (
			et === OsEventTypeList.SCROLL_TOP_EVENT ||
			et === OsEventTypeList.SCROLL_BOTTOM_EVENT
		) {
			if (nextIndex >= 0) {
				this.state.docListIndex = nextIndex
				this.notify()
			}
			return
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			if (nextIndex < 0) return
			const entry = entries[nextIndex]
			if (!entry) return
			this.state.docListIndex = nextIndex
			if (entry.kind === 'folder') {
				void this.enterDocHome(
					this.state.docServerId!,
					this.state.docProjectId!,
					entry.folderId,
				)
			} else {
				void this.openDocFile(entry.file)
			}
		}
	}

	// Called by main.ts when doc session state changes (WS file updates or new connection).
	async onDocUpdate(): Promise<void> {
		if (this.state.screen === 'remote-list') {
			await this.pushRemoteList()
			this.notify()
		} else if (
			this.state.screen === 'doc-home' &&
			this.state.docServerId &&
			this.state.docProjectId
		) {
			const allFiles = getProjectFiles(this.state.docServerId, this.state.docProjectId)
			const files = this.state.docFolderId
				? allFiles.filter((f) => f.folder === this.state.docFolderId)
				: allFiles
			this.state.docListItems = buildDocList(files, !!this.state.docFolderId)
			await this.pushDocHome()
			this.notify()
		}
	}

	// ── Audio ─────────────────────────────────────────────────────────────────

	private handleAudio(raw: unknown) {
		if (this.state.screen !== 'ask') return
		if (this.state.askPhase !== 'recording') return
		const chunk = normalizePcmChunk(raw)
		if (!chunk || chunk.length === 0) return
		this.audioBuffer.push(chunk)
	}

	// ── Rendering ─────────────────────────────────────────────────────────────

	private async renderPage(
		label: Screen,
		container: {
			containerTotalNum: number
			listObject?: ListContainerProperty[]
			textObject?: TextContainerProperty[]
		},
	) {
		const withBusy = this.wrapWithBusy(container)
		if (!this.started) {
			const result = await this.bridge.createStartUpPageContainer(
				new CreateStartUpPageContainer(withBusy),
			)
			this.state.lastCall = `createStartUpPageContainer(${label}) → ${result}`
			console.log('[glasses]', this.state.lastCall)
			if (result === 0) {
				this.started = true
				return true
			}
			return false
		}
		const result = await this.bridge.rebuildPageContainer(
			new RebuildPageContainer(withBusy),
		)
		this.state.lastCall = `rebuildPageContainer(${label}) → ${result}`
		console.log('[glasses]', this.state.lastCall)
		return result
	}

	// If the app is currently marked busy, prepend the in-flight indicator
	// container so it renders at top-right over the screen. `isEventCapture: 0`
	// means it never steals events; as long as the original screen's
	// event-capture container stays LAST, routing is unchanged.
	private wrapWithBusy(container: {
		containerTotalNum: number
		listObject?: ListContainerProperty[]
		textObject?: TextContainerProperty[]
	}) {
		if (!this.state.busy) return container
		const overlay = busyIndicator(glyphFor(this.state.busy))
		return {
			containerTotalNum: container.containerTotalNum + 1,
			listObject: container.listObject,
			textObject: [overlay, ...(container.textObject ?? [])],
		}
	}

	// Mark an LLM / ingest operation in flight. Rebuilds the current screen
	// to include the top-right indicator and starts a tick interval that
	// advances the glyph via textContainerUpgrade (no page rebuild per tick).
	async setBusy(provider: BusyProvider) {
		this.state.busy = { provider, tick: 0 }
		// Rebuild once so the busy container appears; subsequent ticks are
		// in-place upgrades.
		await this.renderCurrent()
		this.stopBusyTick()
		this.busyTickHandle = setInterval(() => {
			if (!this.state.busy) return
			this.state.busy.tick = (this.state.busy.tick + 1) % 3
			void this.bridge
				.textContainerUpgrade(
					new TextContainerUpgrade({
						containerID: BUSY_ID,
						containerName: 'busy',
						contentOffset: 0,
						contentLength: glyphFor(this.state.busy).length,
						content: glyphFor(this.state.busy),
					}),
				)
				.catch(() => {})
		}, BUSY_TICK_MS)
	}

	// Clear the in-flight indicator and rebuild the current screen without it.
	async clearBusy() {
		if (!this.state.busy && !this.busyTickHandle) return
		this.stopBusyTick()
		this.state.busy = null
		await this.renderCurrent()
	}

	private stopBusyTick() {
		if (this.busyTickHandle) {
			clearInterval(this.busyTickHandle)
			this.busyTickHandle = null
		}
	}

	// ── Index resolution ──────────────────────────────────────────────────────

	private resolveIndex(
		next: number | undefined,
		current: number,
		count: number,
	) {
		if (count <= 0) return -1
		if (typeof next === 'number' && Number.isFinite(next)) {
			return Math.min(Math.max(next, 0), count - 1)
		}
		return Math.min(Math.max(current, 0), count - 1)
	}

	private resolveTargetIndex(
		et: OsEventTypeList,
		next: number | undefined,
		current: number,
		count: number,
	) {
		if (count <= 0) return -1
		if (typeof next === 'number' && Number.isFinite(next)) {
			return this.resolveIndex(next, current, count)
		}
		if (et === OsEventTypeList.SCROLL_TOP_EVENT) {
			return this.resolveIndex(current - 1, current, count)
		}
		if (et === OsEventTypeList.SCROLL_BOTTOM_EVENT) {
			return this.resolveIndex(current + 1, current, count)
		}
		return this.resolveIndex(undefined, current, count)
	}

	private listCountForScreen() {
		if (this.state.screen === 'overview') {
			return this.currentItem()?.sections.length ?? 0
		}
		if (this.state.screen === 'qa-bank') {
			return this.currentItem()?.qas?.length ?? 0
		}
		if (this.state.screen === 'mode-menu') return 2
		if (this.state.screen === 'remote-list') {
			return loadDocServers().length || 1
		}
		if (this.state.screen === 'doc-home') {
			return this.state.docListItems.length || 1
		}
		return this.state.items.length + this.homeProjects().length
	}

	private listLabelsForScreen() {
		if (this.state.screen === 'overview') {
			const item = this.currentItem()
			return item ? overviewSectionLabels(item) : []
		}
		if (this.state.screen === 'qa-bank') {
			const item = this.currentItem()
			return item ? qaBankLabels(item) : []
		}
		if (this.state.screen === 'mode-menu') return modeMenuLabels()
		if (this.state.screen === 'remote-list') {
			return remoteListLabels(loadDocServers(), this.buildSessionMap())
		}
		if (this.state.screen === 'doc-home') {
			return docHomeLabels(this.state.docListItems)
		}
		return homeListLabels(this.state.items, this.homeProjectLabels())
	}

	// ── Event normalizers ─────────────────────────────────────────────────────

	private normalizeListEventType(evt: List_ItemEvent) {
		if (evt.eventType !== undefined) return evt.eventType
		if (
			evt.containerName ||
			evt.containerID !== undefined ||
			evt.currentSelectItemName !== undefined ||
			evt.currentSelectItemIndex !== undefined
		) {
			console.debug('[nav:list-infer-click]', {
				containerName: evt.containerName,
				containerID: evt.containerID,
				currentSelectItemName: evt.currentSelectItemName,
				currentSelectItemIndex: evt.currentSelectItemIndex,
			})
			return OsEventTypeList.CLICK_EVENT
		}
		return undefined
	}

	private normalizeTextEventType(evt: Text_ItemEvent) {
		if (evt.eventType !== undefined) return evt.eventType
		console.debug('[nav:text-infer-click]', {
			containerName: evt.containerName,
			containerID: evt.containerID,
		})
		return OsEventTypeList.CLICK_EVENT
	}

	private normalizeSystemEventType(evt: Sys_ItemEvent) {
		if (evt.eventType !== undefined) return evt.eventType
		if (evt.eventSource !== undefined) {
			console.debug('[nav:sys-infer-click]', {
				screen: this.state.screen,
				activeContainerName: this.activeContainerName,
				eventSource: evt.eventSource,
			})
			return OsEventTypeList.CLICK_EVENT
		}
		return undefined
	}

	private normalizeListIndex(evt: List_ItemEvent) {
		const label = evt.currentSelectItemName
		if (label) {
			const matched = this.listLabelsForScreen().findIndex(
				(name) => name === label,
			)
			if (matched >= 0) return matched
		}
		const idx = evt.currentSelectItemIndex
		if (typeof idx !== 'number' || !Number.isFinite(idx)) {
			if (evt.eventType === undefined) {
				if (this.state.screen === 'overview') return this.state.sectionIndex
				if (this.state.screen === 'doc-home') return this.state.docListIndex
				return this.state.itemIndex
			}
			return undefined
		}
		if (idx >= 0 && idx < this.listCountForScreen()) return idx
		const oneBased = idx - 1
		if (oneBased >= 0 && oneBased < this.listCountForScreen()) {
			console.debug('[nav:list-normalize-one-based]', {
				containerName: evt.containerName,
				rawIndex: idx,
				normalizedIndex: oneBased,
			})
			return oneBased
		}
		return idx
	}

	// ── Event routing ─────────────────────────────────────────────────────────

	private handleList(
		et: OsEventTypeList | undefined,
		idx: number | undefined,
		containerName: string | undefined,
	) {
		if (et === undefined) return
		if (
			containerName &&
			this.activeContainerName &&
			containerName !== this.activeContainerName
		) {
			console.debug('[nav:list-ignore-stale]', {
				expected: this.activeContainerName,
				actual: containerName,
				et,
			})
			return
		}
		console.debug('[nav:list]', {
			screen: this.state.screen,
			activeContainerName: this.activeContainerName,
			eventContainerName: containerName,
			idx,
			et,
		})
		if (this.state.screen === 'home') this.handleHomeList(et, idx)
		else if (this.state.screen === 'qa-bank') this.handleQaBankList(et, idx)
		else if (this.state.screen === 'mode-menu') this.handleModeMenuList(et, idx)
		else if (this.state.screen === 'remote-list') this.handleRemoteListInput(et, idx)
		else if (this.state.screen === 'doc-home') this.handleDocHomeList(et, idx)
	}

	private handleHomeList(et: OsEventTypeList, idx: number | undefined) {
		const totalCount = this.state.items.length + this.homeProjects().length
		if (
			et === OsEventTypeList.SCROLL_TOP_EVENT &&
			this.state.itemIndex === 0
		) {
			void this.refreshItems(loadItems())
			return
		}
		const nextIndex = this.resolveTargetIndex(
			et,
			idx,
			this.state.itemIndex,
			totalCount,
		)
		if (
			et === OsEventTypeList.SCROLL_TOP_EVENT ||
			et === OsEventTypeList.SCROLL_BOTTOM_EVENT
		) {
			if (nextIndex >= 0) {
				this.state.itemIndex = nextIndex
				this.notify()
			}
			return
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			if (nextIndex < 0) return
			// Projects render first in the home list (see recent-view.ts),
			// so indices below project count target a project; the
			// remainder map to notes by subtracting the project offset.
			const projects = this.homeProjects()
			const projectCount = projects.length
			if (nextIndex < projectCount) {
				const project = projects[nextIndex]
				if (project)
					void this.enterDocHome(project.serverId, project.projectId, undefined)
				return
			}
			const noteIdx = nextIndex - projectCount
			if (!this.state.items[noteIdx]) return
			const targetId = this.state.items[noteIdx].id
			const reordered = markActive(targetId)
			this.state.items = reordered
			const newIdx = reordered.findIndex((it) => it.id === targetId)
			this.state.itemIndex = newIdx >= 0 ? newIdx : 0
			this.state.sectionIndex = 0
			this.state.readingPageIndex = 0
			console.debug('[nav:home-click]', {
				nextIndex: this.state.itemIndex,
				itemTitle: this.state.items[this.state.itemIndex]?.title,
			})
			void this.pushOverview().then((ok) => {
				console.debug('[nav:home-click-result]', {
					ok,
					screen: this.state.screen,
				})
				this.notify()
			})
			return
		}
		// Double-tap on home soft-hides the UI — the on-glass display
		// goes blank apart from a clock/battery status row, and the
		// next single tap restores. Replaces the previous double-tap-
		// to-exit-app gesture; closing the app is now expected via the
		// Even Hub menu, not from inside Nutshell.
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			this.state.uiHidden = true
			void this.pushBlank().then(() => this.notify())
		}
	}

	private async updateOverviewSelection(item: Item, idx: number) {
		const nav = overviewNavText(item, idx)
		const preview = previewText(item, idx, getPreviewChars())
		const [navOk, previewOk] = await Promise.all([
			this.bridge.textContainerUpgrade(
				new TextContainerUpgrade({
					containerID: OVW_NAV_ID,
					containerName: 'sections',
					contentOffset: 0,
					contentLength: nav.length,
					content: nav,
				}),
			),
			this.bridge.textContainerUpgrade(
				new TextContainerUpgrade({
					containerID: OVW_PREVIEW_ID,
					containerName: 'preview',
					contentOffset: 0,
					contentLength: preview.length,
					content: preview,
				}),
			),
		])
		const ok = navOk && previewOk
		this.state.lastCall = `textContainerUpgrade(overview) → ${ok}`
		console.log('[glasses]', this.state.lastCall)
		if (!ok) {
			await this.pushOverview()
		} else {
			this.notify()
		}
		return ok
	}

	private async updateReadingSelection(
		item: Item,
		pageIndex: number,
		fallbackToRebuild = true,
	) {
		const page = readingPage(item, this.state.sectionIndex, pageIndex)
		this.state.readingPageIndex = page.pageIndex
		const ok = await this.bridge.textContainerUpgrade(
			new TextContainerUpgrade({
				containerID: READ_TEXT_ID,
				containerName: 'reading',
				contentOffset: 0,
				contentLength: byteLength(page.content),
				content: page.content,
			}),
		)
		this.state.lastCall = `textContainerUpgrade(reading) → ${ok}`
		console.log('[glasses]', this.state.lastCall)
		if (!ok) {
			if (fallbackToRebuild && !this.rendering) {
				await this.pushReading()
			}
		} else {
			this.notify()
		}
		return ok
	}

	private handleOverviewInput(et: OsEventTypeList) {
		const item = this.currentItem()
		if (!item) return
		if (et === OsEventTypeList.CLICK_EVENT) {
			const nextIndex = this.resolveTargetIndex(
				et,
				undefined,
				this.state.sectionIndex,
				item.sections.length,
			)
			if (nextIndex < 0 || !item.sections[nextIndex]) return
			this.setSelectedSection(item, nextIndex)
			void this.pushReading().then(() => this.notify())
			return
		}
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			if (this.state.docItem) {
				// Came from doc-home — return there instead of the notes home.
				this.state.docItem = undefined
				void this.pushDocHome().then(() => this.notify())
			} else {
				void this.pushHome(true).then(() => this.notify())
			}
			return
		}
		if (
			et !== OsEventTypeList.SCROLL_TOP_EVENT &&
			et !== OsEventTypeList.SCROLL_BOTTOM_EVENT
		) {
			return
		}
		const nextIndex = this.resolveOverviewScrollIndex(item, et)
		if (nextIndex < 0) return
		void this.syncOverviewSelection(item, nextIndex, 'text')
	}

	private resolveOverviewScrollIndex(item: Item, et: OsEventTypeList) {
		const count = item.sections.length
		if (count <= 0) return -1
		const delta = et === OsEventTypeList.SCROLL_BOTTOM_EVENT ? 1 : -1
		return ((this.state.sectionIndex + delta) % count + count) % count
	}

	private setSelectedSection(item: Item, idx: number) {
		if (!item.sections[idx]) return false
		const changed =
			this.state.sectionIndex !== idx || this.state.readingPageIndex !== 0
		this.state.sectionIndex = idx
		this.state.readingPageIndex = 0
		console.debug('[nav:section-select]', {
			itemIndex: this.state.itemIndex,
			sectionIndex: idx,
			readingPageIndex: 0,
			sectionHeading: item.sections[idx]?.heading,
			changed,
		})
		return changed
	}

	private async syncOverviewSelection(
		item: Item,
		idx: number,
		source: 'text' | 'sys',
	) {
		const changed = this.setSelectedSection(item, idx)
		if (!changed) {
			this.notify()
			return
		}
		console.debug('[nav:overview-sync]', { source, sectionIndex: idx })
		await this.updateOverviewSelection(item, idx)
	}

	private handleReadingInput(et: OsEventTypeList, source: 'text' | 'sys') {
		const item = this.currentItem()
		if (!item) return
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			void this.pushOverview().then(() => this.notify())
			return
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			void this.enterAsk()
			return
		}
		if (
			et !== OsEventTypeList.SCROLL_TOP_EVENT &&
			et !== OsEventTypeList.SCROLL_BOTTOM_EVENT
		) {
			return
		}
		const targetPageIndex = this.resolveReadingPageIndex(item, et)
		if (
			targetPageIndex === null ||
			targetPageIndex === this.state.readingPageIndex
		)
			return
		void this.syncReadingSelection(item, targetPageIndex, source)
	}

	private resolveReadingPageIndex(item: Item, et: OsEventTypeList) {
		const current = readingPage(
			item,
			this.state.sectionIndex,
			this.state.readingPageIndex,
		)
		if (et === OsEventTypeList.SCROLL_TOP_EVENT) {
			return current.pageIndex > current.minPageIndex
				? current.pageIndex - 1
				: null
		}
		if (et === OsEventTypeList.SCROLL_BOTTOM_EVENT) {
			return current.pageIndex < current.maxPageIndex
				? current.pageIndex + 1
				: null
		}
		return null
	}

	private async syncReadingSelection(
		item: Item,
		pageIndex: number,
		source: 'text' | 'sys',
	) {
		const changed = this.state.readingPageIndex !== pageIndex
		this.state.readingPageIndex = pageIndex
		if (!changed) {
			this.notify()
			return
		}
		console.debug('[nav:reading-sync]', {
			source,
			sectionIndex: this.state.sectionIndex,
			readingPageIndex: pageIndex,
		})
		await this.updateReadingSelection(item, pageIndex)
	}

	private handleText(
		et: OsEventTypeList | undefined,
		containerName: string | undefined,
	) {
		if (et === undefined) return
		// While the UI is soft-hidden the only container on screen is the
		// blank tap target (containerName === 'blank'). Any tap on it
		// clears the hidden flag and re-renders whatever screen we left
		// off on. Double-tap and other gestures are intentionally no-ops
		// for v1 — single-tap-to-restore is the whole vocabulary here.
		if (this.state.uiHidden) {
			if (et === OsEventTypeList.CLICK_EVENT) {
				this.state.uiHidden = false
				this.stopBlankTick()
				void this.renderCurrent().then(() => this.notify())
			}
			return
		}
		if (this.state.screen === 'overview') {
			if (containerName && containerName !== 'preview') return
			this.handleOverviewInput(et)
			return
		}
		if (this.state.screen === 'ask') {
			// Only the ask overlay is event-capturing in this screen, so any text
			// event belongs to it. A strict containerName match used to drop
			// dismiss double-taps that arrived tagged with the reading background.
			this.handleAskInput(et)
			return
		}
		if (this.state.screen === 'qa-detail') {
			this.handleQaDetailInput(et)
			return
		}
		if (this.state.screen === 'chat') {
			this.handleChatInput(et)
			return
		}
		if (this.state.screen !== 'reading') return
		if (
			containerName &&
			this.activeContainerName &&
			containerName !== this.activeContainerName
		) {
			console.debug('[nav:text-ignore-stale]', {
				expected: this.activeContainerName,
				actual: containerName,
				et,
			})
			return
		}
		console.debug('[nav:text]', {
			screen: this.state.screen,
			activeContainerName: this.activeContainerName,
			eventContainerName: containerName,
			et,
		})
		this.handleReadingInput(et, 'text')
	}

	private handleSystem(evt: Sys_ItemEvent) {
		const et = this.normalizeSystemEventType(evt)

		if (et === OsEventTypeList.FOREGROUND_ENTER_EVENT) {
			void this.renderCurrent()
			return
		}

		if (
			this.state.screen === 'overview' &&
			(et === OsEventTypeList.SCROLL_TOP_EVENT ||
				et === OsEventTypeList.SCROLL_BOTTOM_EVENT)
		) {
			const item = this.currentItem()
			if (!item) return
			const nextIndex = this.resolveOverviewScrollIndex(item, et)
			if (nextIndex < 0) return
			void this.syncOverviewSelection(item, nextIndex, 'sys')
			return
		}

		if (
			this.state.screen === 'reading' &&
			(et === OsEventTypeList.SCROLL_TOP_EVENT ||
				et === OsEventTypeList.SCROLL_BOTTOM_EVENT ||
				et === OsEventTypeList.DOUBLE_CLICK_EVENT ||
				et === OsEventTypeList.CLICK_EVENT)
		) {
			this.handleReadingInput(et, 'sys')
			return
		}

		if (
			this.state.screen === 'ask' &&
			(et === OsEventTypeList.CLICK_EVENT ||
				et === OsEventTypeList.DOUBLE_CLICK_EVENT)
		) {
			this.handleAskInput(et)
			return
		}

		if (
			this.state.screen === 'qa-bank' &&
			(et === OsEventTypeList.SCROLL_TOP_EVENT ||
				et === OsEventTypeList.SCROLL_BOTTOM_EVENT ||
				et === OsEventTypeList.CLICK_EVENT ||
				et === OsEventTypeList.DOUBLE_CLICK_EVENT)
		) {
			this.handleQaBankList(et, undefined)
			return
		}

		if (
			this.state.screen === 'qa-detail' &&
			et === OsEventTypeList.DOUBLE_CLICK_EVENT
		) {
			this.handleQaDetailInput(et)
			return
		}

		if (
			this.state.screen === 'overview' &&
			et === OsEventTypeList.CLICK_EVENT
		) {
			this.handleOverviewInput(OsEventTypeList.CLICK_EVENT)
			return
		}

		// List screens that receive scroll/click via sysEvent
		if (
			(this.state.screen === 'mode-menu' ||
				this.state.screen === 'remote-list' ||
				this.state.screen === 'doc-home') &&
			(et === OsEventTypeList.SCROLL_TOP_EVENT ||
				et === OsEventTypeList.SCROLL_BOTTOM_EVENT ||
				et === OsEventTypeList.CLICK_EVENT)
		) {
			if (this.state.screen === 'mode-menu') this.handleModeMenuList(et, undefined)
			else if (this.state.screen === 'remote-list') this.handleRemoteListInput(et, undefined)
			else this.handleDocHomeList(et, undefined)
			return
		}

		if (et !== OsEventTypeList.DOUBLE_CLICK_EVENT) return

		console.debug('[nav:sys-double-click]', {
			screen: this.state.screen,
			activeContainerName: this.activeContainerName,
			eventSource: evt.eventSource,
		})

		if (this.state.screen === 'home') {
			// Soft-hide the on-glass display. Replaces the previous double-
			// tap-to-exit-app gesture; closing the app is now expected via
			// the Even Hub menu, not from inside Nutshell. Single tap on
			// the blank surface restores. (The duplicate patch in
			// handleHomeList was unreachable — the bridge fires home double-
			// tap as a system event, not a list event, so the system path
			// is the only one that matters.)
			this.state.uiHidden = true
			void this.pushBlank().then(() => this.notify())
			return
		}
		if (this.state.screen === 'mode-menu') {
			// Same — double-tap on the root menu hides the UI.
			this.state.uiHidden = true
			void this.pushBlank().then(() => this.notify())
			return
		}
		if (this.state.screen === 'chat') {
			// Chat screen exits back to home on tap (single or double).
			// Route the system-level double-tap there too.
			this.handleChatInput(et)
			return
		}
		if (this.state.screen === 'remote-list') {
			void this.pushModeMenu().then(() => this.notify())
			return
		}
		if (this.state.screen === 'doc-home') {
			if (this.state.docFolderId) {
				void this.enterDocHome(
					this.state.docServerId!,
					this.state.docProjectId!,
					undefined,
				)
			} else {
				void this.pushHome(true).then(() => this.notify())
			}
			return
		}
		if (this.state.screen === 'overview') {
			if (this.state.docItem) {
				this.state.docItem = undefined
				void this.pushDocHome().then(() => this.notify())
			} else {
				void this.pushHome(true).then(() => this.notify())
			}
			return
		}
		if (this.state.screen === 'reading') {
			void this.pushOverview().then(() => this.notify())
		}
	}

	async refreshItems(items: Item[]) {
		this.state.items = items
		if (this.state.itemIndex >= items.length) {
			this.state.itemIndex = Math.max(0, items.length - 1)
		}
		// Don't redraw the home list while UI is soft-hidden. The new
		// items are now in state; the user will see them when they tap
		// to restore.
		if (this.state.screen === 'home' && !this.state.uiHidden) {
			await this.pushHome()
		}
		this.notify()
	}

	// Re-render whatever screen is currently shown. Used by the Layout
	// settings card so changes to topic split / preview caps / indent
	// mode take effect immediately on the glasses.
	async repush() {
		await this.renderCurrent()
	}

	private logEvent(kind: 'list' | 'text' | 'sys', payload: object) {
		console.debug(`[event:${kind}]`, payload)
	}
}

// Soft-hide status row: 24-h time on the left, battery icon + percent
// on the right, hand-padded to space them apart. The G2 SDK renders
// the proportional font so exact column alignment isn't possible —
// 28 spaces of separation lands the battery near the right edge at
// the default container width without clipping.
// Render the running conversation as flowing text — each committed
// prompt prefixed with "> " on its own line, blank line between them
// for readability. Newest at the bottom so the user's eye sits near
// the input region underneath. Truncated to a comfortable line width
// (proportional font; 60 chars ~ default-screen width).
function formatChatHistory(prompts: string[]): string {
	if (prompts.length === 0) return ''
	const cleaned = prompts
		.map((p) => sanitize(p).replace(/\s+/g, ' ').trim())
		.filter((p) => p.length > 0)
	return cleaned
		.slice(-8)
		.map((p) => `> ${trunc(p, 60)}`)
		.join('\n\n')
}

function formatBlankStatus(batteryLevel: number | undefined): string {
	const time = new Date().toLocaleTimeString([], {
		hour: '2-digit',
		minute: '2-digit',
		hour12: false,
	})
	const battery =
		typeof batteryLevel === 'number' ? `🔋 ${Math.round(batteryLevel)}%` : ''
	if (!battery) return time
	return `${time}${' '.repeat(28)}${battery}`
}
