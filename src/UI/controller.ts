import {
	EvenAppBridge,
	CreateStartUpPageContainer,
	RebuildPageContainer,
	ListContainerProperty,
	ListItemContainerProperty,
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
import { formatRelative } from '../format'
import {
	ASK_ANSWER_BYTES,
	ASK_MIN_RECORDING_MS,
	ASK_TEXT_ID,
	MENU_TIME_ID,
	MENU_LIST_ID,
	BUSY_ID,
	BUSY_TICK_MS,
	CHAT_COUNTER_H,
	CHAT_COUNTER_ID,
	CHAT_COUNTER_W,
	CHAT_INPUT_ID,
	CHAT_NAV_ID,
	CHAT_PREVIEW_ID,
	CHAT_SESSIONS_ID,
	CHAT_SESSIONS_TITLE_ID,
	CHAT_STREAM_ID,
	CHAT_PERM_TITLE_ID,
	CHAT_PERM_LIST_ID,
	CHAT_CHOICE_TITLE_ID,
	CHAT_CHOICE_LIST_ID,
	H,
	TITLE_BAR_H,
	ITEM_NAME_MAX,
	OVW_GAP,
	OVW_NAV_ID,
	OVW_PREVIEW_ID,
	READ_TEXT_ID,
	STARTUP_READING_BYTES,
	STARTUP_TEXT_BYTES,
	W,
} from './constants'
import {
	CHAT_INPUT_HEIGHT_MIN,
	getChatInputHeight,
	getPreviewChars,
	getTopicSplit,
} from '../client/glasses-layout'
import { getSessions, markSessionActive } from '../state/sessions'
import type { Session } from '../types'
import { busyIndicator, glyphFor, type BusyProvider, type BusyState } from './busy-indicator'
import { notesList, notesListLabels, notesTitle } from './notes-view'
import {
	overviewNav,
	overviewNavText,
	overviewPreview,
	overviewSectionLabels,
	previewText,
	windowedNavText,
} from './long-form-view'
import { OVERVIEW_WINDOW_SIZE } from './constants'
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
	| 'notes'
	| 'overview'
	| 'reading'
	| 'ask'
	| 'qa-bank'
	| 'qa-detail'
	| 'mode-menu'
	| 'remote-list'
	| 'doc-home'
	// Three-screen chat surface. `chat-list` is the long-form-shape
	// (topic list left, preview right). `chat-prompt` is the split
	// (stream container top, input region bottom; input region is the
	// only event-capturing container on this screen). `chat-expanded`
	// is the full-screen stream with paging — the input region is
	// dismissed but the typed prompt is preserved on the phone side
	// and re-shown when we return.
	| 'chat-list'
	| 'chat-prompt'
	| 'chat-expanded'
	// Glasses-side sessions picker. Reached from the root menu
	// menu when "chat" is the selected nav target. Scrolling moves
	// between sessions; click enters the selected one (which seeds
	// chat state and pushes chat-list).
	| 'chat-sessions'
	// Hands-free Claude Code permission/choice surfaces. Pushed
	// automatically when a cc-permission-request / cc-choice-request
	// arrives; phone overlay renders in parallel so the user can
	// commit from either surface, whichever picks first wins. Returns
	// to whatever screen was active before the request fired.
	| 'chat-permission'
	| 'chat-choice'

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
	// pushMenu to render the corner battery readout. Undefined when the
	// SDK hasn't reported one yet.
	batteryLevel?: number
	// Chat tab — phone is the source of truth for everything except
	// the live keystroke echo (chatDisplayedInput). Topic strings are
	// pre-truncated by the phone using the same layout knobs the
	// overview / doc-home labelers use; glasses render verbatim.
	chatTitle?: string
	chatTopics?: string[]              // pre-truncated topic labels
	chatTopicIndex?: number            // selected topic in chat-list / chat-prompt
	chatStreamText?: string            // full text of the selected prompt + reply
	chatStreamPageIndex?: number       // current page in chat-expanded
	chatDisplayedInput?: string        // live keystroke echo from /chat/keys WS
	// STT hint text shown in the chat-prompt input region when the
	// input is empty AND we're in voice mode. Replaces the cursor
	// with "Tap to record" / "Listening…" so the user reads the
	// affordance instead of a blinking cursor that doesn't apply
	// during dictation. Cleared by the phone when text mode is on
	// or actual content lands.
	chatPromptHint?: string
	// Cross-topic scrolling on chat-expanded — when the user scrolls
	// past the last page of the current topic, we bump chatTopicIndex
	// and ask the phone for the new content via chatTopicChangeHandler.
	// When the new content arrives via setChatTopics, the page index
	// should land at 0 normally — but for backward overscroll (from the
	// first page of the current topic), we want to land on the LAST
	// page of the previous topic. This flag carries that intent across
	// the async hop.
	chatExpandedJumpToLast?: boolean
	// Root menu nav target. The selected entry gets isEventCapture=1
	// (so the SDK's list rendering bolds its single item) and a tap
	// navigates to that target. Scroll toggles between 'chat' and
	// 'notes'.
	menuTarget?: 'chat' | 'notes'
	// chat-sessions screen — sessions picker on glasses, mirrors the
	// phone-side list. Index tracks the highlighted row.
	chatSessionsIndex?: number
	// Hands-free Claude Code request state. When non-null, the
	// glasses are on chat-permission / chat-choice with this payload
	// rendered. previousScreen captures whatever screen was active
	// when the request arrived so we can restore on commit / cancel.
	chatPermissionRequest?: {
		requestId: string
		toolName: string
		input: unknown
	} | null
	chatPermissionIndex?: number
	chatChoiceRequest?: {
		requestId: string
		question: string
		options: string[]
	} | null
	chatChoiceIndex?: number
	chatPreviousScreen?: Screen
	onChange?: () => void
}

export class GlassesApp {
	private bridge: EvenAppBridge
	private state: AppState
	private started = false
	private rendering = false
	private activeContainerName:
		| 'notes'
		| 'sections'
		| 'reading'
		| 'preview'
		| 'ask'
		| 'qa-bank'
		| 'qa-detail'
		| 'mode-menu'
		| 'remote-list'
		| 'doc-home'
		| 'chat-nav'
		| 'chat-input'
		| 'chat-stream'
		| 'chat-sessions'
		| 'chat-perm'
		| 'chat-choice'
		| 'menu'
		| null = null
	private audioBuffer: Uint8Array[] = []
	private askInFlight = false
	private micActive = false
	private askRecordingStartedAt = 0
	private busyTickHandle: ReturnType<typeof setInterval> | null = null
	// Set whenever a click triggers a screen change. handleSystem
	// suppresses sys-event echoes for a short window so the same tap
	// doesn't double-fire on the new screen — e.g. menu CLICK →
	// chat-sessions, then the residual sysEvent CLICK from the same
	// tap landing on chat-sessions and auto-entering the first session.
	private lastNavAt = 0

	constructor(bridge: EvenAppBridge, state: AppState) {
		this.bridge = bridge
		this.state = state
	}

	async start() {
		this.bridge.onEvenHubEvent((evt) => {
			if (evt.listEvent) {
				this.logEvent('list', evt.listEvent)
				const idx = this.normalizeListIndex(evt.listEvent)
				const normalizedEt = this.normalizeListEventType(evt.listEvent)
				if (this.state.uiHidden) {
					console.debug('[menu:listEvent-raw]', {
						containerName: evt.listEvent.containerName,
						eventType: evt.listEvent.eventType,
						currentSelectItemIndex: evt.listEvent.currentSelectItemIndex,
						currentSelectItemName: evt.listEvent.currentSelectItemName,
						normalizedIdx: idx,
						normalizedEt,
					})
				}
				this.handleList(
					normalizedEt,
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
					void this.pushMenu()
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
		// itself is preserved so the next root-menu tap can re-render
		// exactly where the user left off.
		if (this.state.uiHidden) {
			await this.pushMenu()
			return
		}
		if (this.state.screen === 'notes') await this.pushNotes()
		else if (this.state.screen === 'overview') await this.pushOverview()
		else if (this.state.screen === 'ask') await this.pushAsk()
		else if (this.state.screen === 'qa-bank') await this.pushQaBankList()
		else if (this.state.screen === 'qa-detail') await this.pushQaDetail()
		else if (this.state.screen === 'mode-menu') await this.pushModeMenu()
		else if (this.state.screen === 'remote-list') await this.pushRemoteList()
		else if (this.state.screen === 'doc-home') await this.pushDocHome()
		else if (this.state.screen === 'chat-list') await this.pushChatList()
		else if (this.state.screen === 'chat-prompt') await this.pushChatPrompt()
		else if (this.state.screen === 'chat-expanded') await this.pushChatExpanded()
		else if (this.state.screen === 'chat-sessions') await this.pushChatSessions()
		else if (this.state.screen === 'chat-permission') await this.pushChatPermission()
		else if (this.state.screen === 'chat-choice') await this.pushChatChoice()
		else await this.pushReading()
		this.notify()
	}

	// Flat list of projects across every connected server. One row per project
	// is appended to the home list.
	private notesProjects(): ProjectSummary[] {
		return listAllProjects()
	}

	private notesProjectLabels(): string[] {
		return this.notesProjects().map((p) => {
			const suffix = `  (${p.fileCount})`
			const name = trunc(sanitize(p.name), ITEM_NAME_MAX - suffix.length - 4)
			return `📡 ${name}${suffix}`
		})
	}

	private async pushNotes(resetFocus = false) {
		if (this.rendering) return false
		this.rendering = true
		if (resetFocus) this.state.itemIndex = 0
		const title = notesTitle()
		const serverLabels = this.notesProjectLabels()
		const list = notesList(this.state.items, serverLabels)
		try {
			const ok = await this.renderPage('notes', {
				containerTotalNum: 2,
				textObject: [title],
				listObject: [list],
			})
			if (!ok) return false
			this.state.screen = 'notes'
			this.state.docItem = undefined
			this.activeContainerName = 'notes'
			return true
		} finally {
			this.rendering = false
		}
	}

	private async pushOverview() {
		const item = this.currentItem()
		if (!item) return this.pushNotes()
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
	private async pushMenu() {
		if (this.rendering) {
			console.debug('[menu:pushMenu] skipped (already rendering)')
			return false
		}
		console.debug('[menu:pushMenu] start', {
			menuTarget: this.state.menuTarget,
		})
		this.rendering = true
		const status = formatMenuTime(this.state.batteryLevel)
		// Top-left corner placement — pulls the menu out of the user's
		// central field of view so they can keep working / walking /
		// whatever and still glance the time + chat/notes options
		// peripherally. Time stacked above the chat/notes list, both
		// left-aligned to the same x so they read as one column.
		// Margin from the left edge is a few pixels so glyphs don't
		// kiss the bezel.
		const LEFT_MARGIN = 16
		const TIME_W = 200
		const TIME_H = 40
		const TIME_Y = 0
		const time = new TextContainerProperty({
			xPosition: LEFT_MARGIN + 10,
			yPosition: TIME_Y,
			width: TIME_W,
			height: TIME_H,
			borderWidth: 0,
			borderColor: 0,
			borderRadius: 0,
			paddingLength: 0,
			containerID: MENU_TIME_ID,
			containerName: 'menu-time',
			isEventCapture: 0,
			content: status,
		})
		// Drop the SDK's selection border; the `> ` marker on the active
		// row signals selection instead. Earlier we tried marker-based
		// labels and hit a label-mismatch bug — listLabelsForScreen
		// returned the static '  chat' / '  notes' shape while pushMenu
		// rendered the marker shape, breaking normalizeListIndex's
		// label-match path. Now BOTH places build labels from the same
		// menuTarget so they stay in sync. Selected row prefix is `> `,
		// unselected is two leading spaces (preserves alignment).
		const labels = listLabelsForMenu(this.state.menuTarget)
		const MENU_W = 160
		const MENU_Y = TIME_H - 35
		// Bumped per-row height — extends the list container further
		// down the screen so chat / notes have visible breathing room
		// instead of being cramped against the time strip. Stays well
		// above the SDK's ~50 px row-truncation threshold so no scroll
		// indicator appears.
		const MENU_ROW_H = 75
		const MENU_H = Math.min(H - MENU_Y - 4, labels.length * MENU_ROW_H + 8)
		const menu = new ListContainerProperty({
			xPosition: LEFT_MARGIN - 5,
			yPosition: MENU_Y,
			width: MENU_W,
			height: MENU_H,
			borderWidth: 0,
			borderColor: 5,
			borderRadius: 0,
			paddingLength: 4,
			containerID: MENU_LIST_ID,
			containerName: 'menu',
			isEventCapture: 1,
			itemContainer: new ListItemContainerProperty({
				itemCount: labels.length,
				itemWidth: MENU_W - 8,
				isItemSelectBorderEn: 0,
				itemName: labels,
			}),
		})
		try {
			const ok = await this.renderPage('menu', {
				containerTotalNum: 2,
				textObject: [time],
				listObject: [menu],
			})
			console.debug('[menu:pushMenu] renderPage →', ok)
			if (!ok) return false
			this.activeContainerName = 'menu'
			this.startMenuTick()
			return true
		} finally {
			this.rendering = false
		}
	}

	// While the soft-hide surface is up, re-push it once a minute so the
	// clock stays current. Auto-stops when uiHidden flips false.
	private menuTickHandle: ReturnType<typeof setInterval> | null = null

	private startMenuTick() {
		if (this.menuTickHandle != null) return
		this.menuTickHandle = setInterval(() => {
			if (!this.state.uiHidden) {
				this.stopMenuTick()
				return
			}
			void this.pushMenu()
		}, 30_000)
	}

	private stopMenuTick() {
		if (this.menuTickHandle != null) {
			clearInterval(this.menuTickHandle)
			this.menuTickHandle = null
		}
	}

	// ── Chat: three-screen architecture ────────────────────────────────────
	//
	// chat-list (A)      long-form-shape: pre-truncated topic list (left,
	//                    nav-styled) + preview of the selected topic
	//                    (right). Tap → chat-prompt. Double-tap → exit.
	//
	// chat-prompt (B)    split: stream container (top, the selected
	//                    prompt's content + future response) + input
	//                    region (bottom, live keystroke echo from the
	//                    phone's WS feed). The input region is the
	//                    only event-capturing container — single tap
	//                    fires the phone-side send handler, double tap
	//                    → chat-expanded. Bottom-region height is the
	//                    chat-input-height layout knob.
	//
	// chat-expanded (C)  full-screen stream with paging (same shape as
	//                    reading view). Single tap → back to chat-prompt
	//                    (input region restored, phone-side draft
	//                    preserved). Double tap → back to chat-list.
	//                    Scroll → page through the content.
	//
	// Phone is the source of truth — topic strings arrive pre-truncated
	// using the same layout knobs (`getTopicChars`/`getTopicSplit`) the
	// overview nav uses, so glasses just render verbatim. Stream content
	// arrives in full and is paged on the glasses side using
	// STARTUP_TEXT_BYTES (matching the reading view's contract).

	// True while a chat-list rebuild is in flight; reset to false on
	// every push completion. Used together with chatListRenderQueued
	// (below) to retry a render that arrived while another was busy.
	// The streaming-preview bug we shipped 0.27.0 to fix: scrolling
	// fired pushChatList immediately AND triggered a second pushChatList
	// via the phone's setChatTopics callback. The second was dropped
	// because rendering=true, leaving the preview stuck on the previous
	// turn's content. Queueing closes that gap without changing
	// callers.
	private chatListRenderQueued = false
	private async pushChatList() {
		if (this.rendering) {
			this.chatListRenderQueued = true
			return false
		}
		this.rendering = true
		this.chatListRenderQueued = false
		const split = getTopicSplit()
		const topics = this.state.chatTopics ?? []
		const idx = Math.max(0, Math.min(this.state.chatTopicIndex ?? 0, Math.max(0, topics.length - 1)))
		this.state.chatTopicIndex = idx
		// Same windowed nav formatter the overview screen uses — `>`
		// marker on the active row, `↑` / `↓` glyphs when more rows
		// exist beyond the visible window. Keeps the topic-list shape
		// consistent with the long-form view.
		const navText = windowedNavText(topics, idx, OVERVIEW_WINDOW_SIZE)
		// Preview pane shows the same content as chat-expanded but cleaned
		// up for the side-by-side overview shape. The earlier [i/N] +
		// truncated-topic header duplicated the topic-list-on-the-left
		// for no payoff; dropped. The leading `> ` marker is meaningful
		// in chat-expanded (signals "this was the prompt") but reads as
		// noise in the preview where the prompt naturally sits at the
		// top — strip it. The 3-newline separator between prompt and
		// reply is also a chat-expanded affordance that wastes vertical
		// space here; collapse to a single blank line.
		let previewSrc = this.state.chatStreamText ?? ''
		previewSrc = previewSrc.replace(/^> /, '')
		previewSrc = previewSrc.replace(/\n{3,}/g, '\n\n')
		// Cap to the user's preview-chars preference so the chat KnobsRow
		// slider actually has an effect — was previously rendering the
		// full STARTUP_TEXT_BYTES (999B) regardless of slider position.
		// chat-expanded paginates the full reply on tap, so this is a
		// "show less in the overview, tap to read" knob rather than a
		// content-truncation one. Same shape as the overview screen.
		const previewBudget = Math.min(STARTUP_TEXT_BYTES, getPreviewChars())
		const previewBody = truncBytes(previewSrc, previewBudget)
		const nav = new TextContainerProperty({
			xPosition: 0,
			yPosition: 0,
			width: split - OVW_GAP,
			height: H,
			borderWidth: 1,
			borderColor: 8,
			borderRadius: 12,
			paddingLength: 4,
			containerID: CHAT_NAV_ID,
			containerName: 'chat-nav',
			isEventCapture: 0,
			content: navText || '(no prompts yet)',
		})
		const preview = new TextContainerProperty({
			xPosition: split + OVW_GAP,
			yPosition: 0,
			width: W - split - OVW_GAP,
			height: H,
			borderWidth: 0,
			borderColor: 5,
			borderRadius: 0,
			paddingLength: 4,
			containerID: CHAT_PREVIEW_ID,
			containerName: 'chat-preview',
			isEventCapture: 1,
			content: previewBody || '(empty)',
		})
		try {
			const ok = await this.renderPage('chat-list', {
				containerTotalNum: 2,
				textObject: [nav, preview],
			})
			if (!ok) return false
			this.state.screen = 'chat-list'
			this.activeContainerName = 'chat-nav'
			return true
		} finally {
			this.rendering = false
			// Re-fire if a render came in while we were busy. The state
			// has whatever the latest call set (chatStreamText etc.),
			// so the next render picks up the freshest values.
			if (this.chatListRenderQueued) {
				this.chatListRenderQueued = false
				void this.pushChatList()
			}
		}
	}

	// Coalesces rebuild requests that arrive while a previous one is in
	// flight. Without this, the second request hits the `if (rendering)
	// return false` guard and is silently dropped — which strands the
	// screen at whatever state the in-flight render snapshotted (e.g.
	// filled-input height after the user double-tap-cleared the draft,
	// or MIN-input height after the first interim STT token arrived
	// before we got a chance to expand). Same coalescing pattern
	// even-toolkit's `useGlasses` uses internally.
	private chatPromptRebuildPending = false
	private async pushChatPrompt() {
		if (this.rendering) {
			this.chatPromptRebuildPending = true
			return false
		}
		this.rendering = true
		// In STT mode while empty (idle / connecting / listening) the
		// input container only needs room for the hint string, so we
		// shrink to the minimum height — gives the stream container more
		// vertical room to show streamed reply text. Once a transcript
		// lands (inputText.length > 0) we expand back to the user's
		// chosen height so the prompt doesn't get clipped.
		const userInputHeight = getChatInputHeight()
		const sttEmpty =
			this.chatPromptInputMode === 'stt' && !(this.state.chatDisplayedInput ?? '').length
		const inputHeight = sttEmpty ? CHAT_INPUT_HEIGHT_MIN : userInputHeight
		const streamHeight = Math.max(40, H - inputHeight)
		const inputTop = H - inputHeight
		const streamText = truncBytes(this.state.chatStreamText ?? '', STARTUP_TEXT_BYTES)
		const inputText = this.state.chatDisplayedInput ?? ''
		const counterText = this.chatCounterEnabled ? formatChatCounter(inputText) : ''
		// Show the cursor on the very first render too so the user
		// always knows where they are; the tick takes over from here.
		this.cursorVisible = true
		// STT mode replaces the empty cursor with a textual hint so the
		// user knows what to do (tap to start recording / listening for
		// audio) instead of staring at a blinking cursor. Once dictation
		// produces text, inputText fills and the hint goes away.
		const hint = this.state.chatPromptHint
		const cursorSuppressed = this.chatPromptCursorSuppressed
		const inputContent = inputText
			? inputText + (cursorSuppressed ? '' : '|')
			: hint
			? hint
			: cursorSuppressed
			? ''
			: '|'
		const stream = new TextContainerProperty({
			xPosition: 0,
			yPosition: 0,
			width: W,
			height: streamHeight,
			borderWidth: 0,
			borderColor: 0,
			borderRadius: 0,
			paddingLength: 6,
			containerID: CHAT_STREAM_ID,
			containerName: 'chat-stream',
			isEventCapture: 0,
			content: streamText || '(no content yet)',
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
			containerName: 'chat-input',
			isEventCapture: 1,
			content: inputContent,
		})
		// 0/999 counter — top-right corner. Always rendered so we can
		// `textContainerUpgrade` it without rebuilds; visibility is
		// controlled by the content (empty string when ≤1 char).
		const counter = new TextContainerProperty({
			xPosition: W - CHAT_COUNTER_W - 4,
			yPosition: 4,
			width: CHAT_COUNTER_W,
			height: CHAT_COUNTER_H,
			borderWidth: 0,
			borderColor: 0,
			borderRadius: 0,
			// 2 px padding (was 4) + wider container so '999/999' fits
			// on one line without wrapping into the SDK's scroll-mode
			// fallback. Same gotcha that bit BUSY_H — proportional font
			// + tight box → silent wrap.
			paddingLength: 2,
			containerID: CHAT_COUNTER_ID,
			containerName: 'chat-counter',
			isEventCapture: 0,
			content: counterText || ' ',
		})
		try {
			const ok = await this.renderPage('chat-prompt', {
				containerTotalNum: 3,
				textObject: [stream, input, counter],
			})
			if (!ok) return false
			this.state.screen = 'chat-prompt'
			this.activeContainerName = 'chat-input'
			this.startCursorTick()
			return true
		} finally {
			this.rendering = false
			// Coalesced trailing rebuild — see chatPromptRebuildPending.
			if (this.chatPromptRebuildPending) {
				this.chatPromptRebuildPending = false
				queueMicrotask(() => void this.pushChatPrompt())
			}
		}
	}

	private async pushChatExpanded() {
		if (this.rendering) return false
		this.rendering = true
		const fullText = this.state.chatStreamText ?? ''
		const pages = paginateBytes(fullText, STARTUP_TEXT_BYTES)
		const idx = Math.max(0, Math.min(this.state.chatStreamPageIndex ?? 0, pages.length - 1))
		this.state.chatStreamPageIndex = idx
		const pageText = pages[idx] ?? '(empty)'
		const stream = new TextContainerProperty({
			xPosition: 0,
			yPosition: 0,
			width: W,
			height: H,
			borderWidth: 0,
			borderColor: 0,
			borderRadius: 0,
			paddingLength: 6,
			containerID: CHAT_STREAM_ID,
			containerName: 'chat-stream',
			isEventCapture: 1,
			content: pageText || '(empty)',
		})
		try {
			const ok = await this.renderPage('chat-expanded', {
				containerTotalNum: 1,
				textObject: [stream],
			})
			if (!ok) return false
			this.state.screen = 'chat-expanded'
			this.activeContainerName = 'chat-stream'
			return true
		} finally {
			this.rendering = false
		}
	}

	// Sessions picker on glasses. Shown when "chat" is selected from the
	// root menu and tapped. Lists the phone-side sessions singleton.
	// Tapping a session loads it into chat state and pushes chat-list.
	private async pushChatSessions() {
		if (this.rendering) {
			console.debug('[chat-sessions:push] skipped (already rendering)')
			return false
		}
		this.rendering = true
		const sessions = getSessions()
		console.debug('[chat-sessions:push] start', {
			sessionCount: sessions.length,
			selectedIdx: this.state.chatSessionsIndex ?? 0,
		})
		// `<stamp> · <title>` matches the notes-list shape so users
		// read the two surfaces the same way. STAMP_COL=10 accounts
		// for "12h ago", "yesterday", etc. (longest typical output);
		// titles get the remaining budget.
		const STAMP_COL = 10
		const labels = sessions.length > 0
			? sessions.map((s) => {
				const stamp = formatRelative(s.lastActiveAt ?? s.createdAt)
				const budget = Math.max(8, ITEM_NAME_MAX - STAMP_COL - 3)
				const title = trunc(sanitize(s.title), budget)
				return `${stamp.padEnd(STAMP_COL)} · ${title}`
			})
			: ['  (no chat sessions yet)']
		const idx = Math.max(0, Math.min(
			this.state.chatSessionsIndex ?? 0,
			Math.max(0, labels.length - 1),
		))
		this.state.chatSessionsIndex = idx
		const title = new TextContainerProperty({
			xPosition: 0,
			yPosition: 0,
			width: W,
			height: TITLE_BAR_H,
			borderWidth: 0,
			borderColor: 0,
			borderRadius: 0,
			paddingLength: 6,
			containerID: CHAT_SESSIONS_TITLE_ID,
			// Container names cap at 16 chars per SDK; the previous
			// 'chat-sessions-title' (19) was silently rejecting the
			// whole rebuild, leaving the screen stuck on the menu and
			// state stuck on `home` — which is why a second tap landed
			// on the first project row.
			containerName: 'sess-title',
			isEventCapture: 0,
			content: 'sessions',
		})
		const list = new ListContainerProperty({
			xPosition: 0,
			yPosition: TITLE_BAR_H,
			width: W,
			height: H - TITLE_BAR_H,
			borderWidth: 0,
			borderColor: 5,
			borderRadius: 0,
			paddingLength: 4,
			containerID: CHAT_SESSIONS_ID,
			containerName: 'chat-sessions',
			isEventCapture: 1,
			itemContainer: new ListItemContainerProperty({
				itemCount: labels.length,
				itemWidth: W - 8,
				isItemSelectBorderEn: 1,
				itemName: labels,
			}),
		})
		try {
			const ok = await this.renderPage('chat-sessions', {
				containerTotalNum: 2,
				textObject: [title],
				listObject: [list],
			})
			console.debug('[chat-sessions:push] renderPage →', ok)
			if (!ok) return false
			this.state.screen = 'chat-sessions'
			this.activeContainerName = 'chat-sessions'
			return true
		} finally {
			this.rendering = false
		}
	}

	// Convert a Session into the chat-list state shape (topics +
	// selectedIndex + streamText) and push chat-list. Same logic the
	// phone-side ChatDetailPane uses; duplicated here so the glasses
	// can drive entry without the phone being on the chat tab.
	private async enterSessionFromGlasses(session: Session): Promise<void> {
		console.debug('[chat-sessions:enter]', {
			id: session.id,
			title: session.title,
			turns: session.turns.length,
		})
		// Sanitized full-length prompts; windowedNavText below applies
		// the per-row cap at render time. Pre-truncating here would
		// cap the slider's effective range to whatever value was
		// active at session-open time.
		const topics = session.turns
			.map((t) => sanitize(t.prompt).replace(/\s+/g, ' ').trim())
			.map((p) => p || '(empty)')
		const selectedIndex = Math.max(0, topics.length - 1)
		const streamText = streamTextForTurn(session.turns[selectedIndex])
		markSessionActive(session.id)
		this.state.chatTitle = session.title
		this.state.chatTopics = topics
		this.state.chatTopicIndex = selectedIndex
		this.state.chatStreamText = streamText
		this.state.chatStreamPageIndex = 0
		this.state.chatDisplayedInput = ''
		// Empty session → land on chat-prompt directly so the user sees
		// the input region; populated session → chat-list.
		if (topics.length === 0) {
			await this.pushChatPrompt()
		} else {
			await this.pushChatList()
		}
		// Mirror the pick to the phone webview so the chat detail pane
		// opens on the same session the glasses just entered. Fires
		// after the glasses render so the phone-side useEffect for
		// "session opened" doesn't re-push duplicate state.
		if (this.chatSessionPickedHandler) this.chatSessionPickedHandler(session.id)
		this.notify()
	}

	private handleChatSessionsList(et: OsEventTypeList, idx: number | undefined) {
		console.debug('[chat-sessions:event]', {
			et,
			etName: OsEventTypeList[et as unknown as number],
			idx,
			currentIdx: this.state.chatSessionsIndex,
		})
		const sessions = getSessions()
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			// Back to the menu — and propagate to the phone so it can
			// close the chat detail pane in lockstep.
			if (this.chatLeftHandler) this.chatLeftHandler()
			this.state.uiHidden = true
			void this.pushMenu().then(() => this.notify())
			return
		}
		if (sessions.length === 0) return
		const nextIndex = this.resolveTargetIndex(
			et,
			idx,
			this.state.chatSessionsIndex ?? 0,
			sessions.length,
		)
		if (
			et === OsEventTypeList.SCROLL_TOP_EVENT ||
			et === OsEventTypeList.SCROLL_BOTTOM_EVENT
		) {
			if (nextIndex >= 0) {
				this.state.chatSessionsIndex = nextIndex
				this.notify()
			}
			return
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			if (nextIndex < 0 || !sessions[nextIndex]) return
			this.state.chatSessionsIndex = nextIndex
			this.lastNavAt = Date.now()
			void this.enterSessionFromGlasses(sessions[nextIndex])
		}
	}

	// ── Hands-free CC permission + choice ────────────────────────────────────
	//
	// chat-permission and chat-choice are auto-pushed when a CC turn
	// fires a request that would otherwise block on the phone overlay.
	// The phone overlay still renders in parallel — whichever surface
	// the user commits on first wins, the other clears.
	//
	// On commit / cancel: returns to whatever screen was active when
	// the request arrived (state.chatPreviousScreen). The default for
	// the permission screen is "Allow once" (cursor lands on row 0); for
	// the choice screen we land on row 0 and force a scroll to commit.

	private static readonly PERMISSION_OPTIONS: Array<{
		decision: 'allow' | 'always-allow' | 'deny'
		label: string
	}> = [
		{ decision: 'allow', label: 'Allow once' },
		{ decision: 'always-allow', label: 'Allow for session' },
		{ decision: 'deny', label: 'Deny' },
	]

	private async pushChatPermission(): Promise<boolean> {
		if (this.rendering) return false
		this.rendering = true
		try {
			const req = this.state.chatPermissionRequest
			if (!req) return false
			// Title bar: "Run <toolName>?" — kept short so the title-bar's
			// 40 px height isn't pushed into wrap territory. Tool name
			// already capped by the SDK + our own truncation, fine to
			// pass through.
			const titleText = `Run ${req.toolName}?`
			const idx = Math.max(0, Math.min(
				this.state.chatPermissionIndex ?? 0,
				GlassesApp.PERMISSION_OPTIONS.length - 1,
			))
			this.state.chatPermissionIndex = idx
			const title = new TextContainerProperty({
				xPosition: 0,
				yPosition: 0,
				width: W,
				height: TITLE_BAR_H,
				borderWidth: 0,
				borderColor: 0,
				borderRadius: 0,
				paddingLength: 6,
				containerID: CHAT_PERM_TITLE_ID,
				containerName: 'perm-title',
				isEventCapture: 0,
				content: titleText,
			})
			const labels = GlassesApp.PERMISSION_OPTIONS.map((o) => o.label)
			const list = new ListContainerProperty({
				xPosition: 0,
				yPosition: TITLE_BAR_H,
				width: W,
				height: H - TITLE_BAR_H,
				borderWidth: 0,
				borderColor: 5,
				borderRadius: 0,
				paddingLength: 4,
				containerID: CHAT_PERM_LIST_ID,
				containerName: 'chat-perm',
				isEventCapture: 1,
				itemContainer: new ListItemContainerProperty({
					itemCount: labels.length,
					itemWidth: W - 8,
					isItemSelectBorderEn: 1,
					itemName: labels,
				}),
			})
			const ok = await this.renderPage('chat-permission', {
				containerTotalNum: 2,
				textObject: [title],
				listObject: [list],
			})
			if (!ok) return false
			this.state.screen = 'chat-permission'
			this.activeContainerName = 'chat-perm'
			return true
		} finally {
			this.rendering = false
		}
	}

	private async pushChatChoice(): Promise<boolean> {
		if (this.rendering) return false
		this.rendering = true
		try {
			const req = this.state.chatChoiceRequest
			if (!req) return false
			// Title bar carries the question (truncated). Long questions
			// get clipped — the phone's overlay shows the full text so
			// this is just the at-a-glance prompt.
			const titleText = trunc(sanitize(req.question), ITEM_NAME_MAX)
			const labels = req.options.length > 0
				? req.options.map((o) => trunc(sanitize(o), ITEM_NAME_MAX))
				: ['  (no options)']
			const idx = Math.max(0, Math.min(
				this.state.chatChoiceIndex ?? 0,
				Math.max(0, labels.length - 1),
			))
			this.state.chatChoiceIndex = idx
			const title = new TextContainerProperty({
				xPosition: 0,
				yPosition: 0,
				width: W,
				height: TITLE_BAR_H,
				borderWidth: 0,
				borderColor: 0,
				borderRadius: 0,
				paddingLength: 6,
				containerID: CHAT_CHOICE_TITLE_ID,
				containerName: 'choice-title',
				isEventCapture: 0,
				content: titleText,
			})
			const list = new ListContainerProperty({
				xPosition: 0,
				yPosition: TITLE_BAR_H,
				width: W,
				height: H - TITLE_BAR_H,
				borderWidth: 0,
				borderColor: 5,
				borderRadius: 0,
				paddingLength: 4,
				containerID: CHAT_CHOICE_LIST_ID,
				containerName: 'chat-choice',
				isEventCapture: 1,
				itemContainer: new ListItemContainerProperty({
					itemCount: labels.length,
					itemWidth: W - 8,
					isItemSelectBorderEn: 1,
					itemName: labels,
				}),
			})
			const ok = await this.renderPage('chat-choice', {
				containerTotalNum: 2,
				textObject: [title],
				listObject: [list],
			})
			if (!ok) return false
			this.state.screen = 'chat-choice'
			this.activeContainerName = 'chat-choice'
			return true
		} finally {
			this.rendering = false
		}
	}

	private handleChatPermissionList(et: OsEventTypeList, idx: number | undefined) {
		const req = this.state.chatPermissionRequest
		if (!req) return
		const total = GlassesApp.PERMISSION_OPTIONS.length
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			// Cancel = deny + return.
			void this.commitChatPermissionDecision('deny')
			return
		}
		const nextIndex = this.resolveTargetIndex(
			et,
			idx,
			this.state.chatPermissionIndex ?? 0,
			total,
		)
		if (
			et === OsEventTypeList.SCROLL_TOP_EVENT ||
			et === OsEventTypeList.SCROLL_BOTTOM_EVENT
		) {
			if (nextIndex >= 0) {
				this.state.chatPermissionIndex = nextIndex
				this.notify()
			}
			return
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			if (nextIndex < 0) return
			this.state.chatPermissionIndex = nextIndex
			this.lastNavAt = Date.now()
			const decision = GlassesApp.PERMISSION_OPTIONS[nextIndex].decision
			void this.commitChatPermissionDecision(decision)
		}
	}

	private handleChatChoiceList(et: OsEventTypeList, idx: number | undefined) {
		const req = this.state.chatChoiceRequest
		if (!req) return
		const total = req.options.length
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			// Cancel = empty choice (server treats empty as "user
			// cancelled" — same as Esc on the phone overlay).
			void this.commitChatChoiceDecision('')
			return
		}
		if (total === 0) return
		const nextIndex = this.resolveTargetIndex(
			et,
			idx,
			this.state.chatChoiceIndex ?? 0,
			total,
		)
		if (
			et === OsEventTypeList.SCROLL_TOP_EVENT ||
			et === OsEventTypeList.SCROLL_BOTTOM_EVENT
		) {
			if (nextIndex >= 0) {
				this.state.chatChoiceIndex = nextIndex
				this.notify()
			}
			return
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			if (nextIndex < 0) return
			this.state.chatChoiceIndex = nextIndex
			this.lastNavAt = Date.now()
			void this.commitChatChoiceDecision(req.options[nextIndex])
		}
	}

	private async commitChatPermissionDecision(
		decision: 'allow' | 'always-allow' | 'deny',
	): Promise<void> {
		const req = this.state.chatPermissionRequest
		if (!req) return
		// Fire the handler first so the phone can dismiss its overlay
		// in lockstep; clear local state next; restore the previous
		// screen last so renderCurrent picks up clean state.
		if (this.chatPermissionDecisionHandler) {
			this.chatPermissionDecisionHandler(req.requestId, decision)
		}
		this.state.chatPermissionRequest = null
		this.state.chatPermissionIndex = 0
		await this.restorePreviousScreen()
	}

	private async commitChatChoiceDecision(choice: string): Promise<void> {
		const req = this.state.chatChoiceRequest
		if (!req) return
		if (this.chatChoiceDecisionHandler) {
			this.chatChoiceDecisionHandler(req.requestId, choice)
		}
		this.state.chatChoiceRequest = null
		this.state.chatChoiceIndex = 0
		await this.restorePreviousScreen()
	}

	private async restorePreviousScreen(): Promise<void> {
		const prev = this.state.chatPreviousScreen
		this.state.chatPreviousScreen = undefined
		if (!prev) {
			// Default fall-back is the menu — safe everywhere, never
			// strands the user on a request screen with stale state.
			// uiHidden=true uses the menu render path; preserves the
			// previous screen field for the next un-hide.
			this.state.uiHidden = true
			await this.pushMenu()
		} else {
			this.state.screen = prev
			this.state.uiHidden = false
			await this.renderCurrent()
		}
		this.notify()
	}

	// Public API — phone-side ChatDetailPane drives these.

	async enterChatList(opts: {
		title?: string
		topics: string[]
		selectedIndex: number
		streamText: string
	}): Promise<void> {
		// Explicitly navigating to chat from the phone always clears the
		// soft-hide flag — uiHidden must not survive a phone-driven
		// screen switch or any subsequent renderCurrent() will re-push the menu.
		this.state.uiHidden = false
		this.stopMenuTick()
		this.state.chatTitle = opts.title
		this.state.chatTopics = opts.topics
		this.state.chatTopicIndex = opts.selectedIndex
		this.state.chatStreamText = opts.streamText
		this.state.chatStreamPageIndex = 0
		this.state.chatDisplayedInput = ''
		await this.pushChatList()
		this.notify()
	}

	async enterChatPrompt(opts: {
		title?: string
		topics?: string[]
		selectedIndex?: number
		streamText: string
	}): Promise<void> {
		this.state.uiHidden = false
		this.stopMenuTick()
		this.state.chatTitle = opts.title
		if (opts.topics != null) this.state.chatTopics = opts.topics
		if (opts.selectedIndex != null) this.state.chatTopicIndex = opts.selectedIndex
		this.state.chatStreamText = opts.streamText
		this.state.chatStreamPageIndex = 0
		await this.pushChatPrompt()
		this.notify()
	}

	async setChatTopics(opts: {
		topics: string[]
		selectedIndex: number
		streamText: string
	}): Promise<void> {
		this.state.chatTopics = opts.topics
		this.state.chatTopicIndex = opts.selectedIndex
		this.state.chatStreamText = opts.streamText
		// chatExpandedJumpToLast carries intent from a backward overscroll
		// (chat-expanded: scroll up past page 0) → land on the last page
		// of the new topic. Cleared after consumption.
		if (
			this.state.chatExpandedJumpToLast &&
			this.state.screen === 'chat-expanded'
		) {
			const pages = paginateBytes(opts.streamText, STARTUP_TEXT_BYTES)
			this.state.chatStreamPageIndex = Math.max(0, pages.length - 1)
			this.state.chatExpandedJumpToLast = false
		} else {
			this.state.chatStreamPageIndex = 0
		}
		if (
			this.state.screen === 'chat-list' ||
			this.state.screen === 'chat-prompt' ||
			this.state.screen === 'chat-expanded'
		) {
			await this.renderCurrent()
			this.notify()
		}
	}

	// Push glasses to chat-prompt if they're somewhere else in the
	// chat surface (chat-list / chat-expanded). Used by the phone-side
	// textarea onFocus so the input region appears on glasses the
	// instant the user touches the keyboard. No-op if already on
	// chat-prompt or off the chat surface entirely (don't yank a user
	// looking at notes back into chat).
	async ensureChatPrompt(): Promise<void> {
		const screen = this.state.screen
		if (screen === 'chat-prompt') return
		if (screen !== 'chat-list' && screen !== 'chat-expanded') return
		await this.pushChatPrompt()
		this.notify()
	}

	// Drop the input region and surface chat-expanded for the streaming
	// reply. Phone's onCommit calls this after enter — same effect as
	// double-tapping the chat-prompt input region on the glasses (which
	// also routes here via handleChatPromptInput). No-op if already on
	// chat-expanded or off the chat surface.
	async enterChatExpanded(): Promise<void> {
		const screen = this.state.screen
		if (screen === 'chat-expanded') return
		if (screen !== 'chat-prompt' && screen !== 'chat-list') return
		await this.pushChatExpanded()
		this.notify()
	}

	async setChatStream(streamText: string): Promise<void> {
		this.state.chatStreamText = streamText
		this.state.chatStreamPageIndex = 0
		if (
			this.state.screen === 'chat-list' ||
			this.state.screen === 'chat-prompt' ||
			this.state.screen === 'chat-expanded'
		) {
			await this.renderCurrent()
			this.notify()
		}
	}

	// Live update of the input region's text. Cheap incremental
	// upgrade — only the chat-input container is mutated. Only meaningful
	// on chat-prompt; on chat-expanded the input region isn't rendered.
	// Also refreshes the 0/999 counter container (top-right of chat-
	// prompt) — visibility is encoded in the rendered text (empty
	// string when ≤1 char), so this single upgrade covers both
	// "show new count" and "hide counter".
	//
	// Renders a blinking '|' cursor at the end of the input so the user
	// can see where the next character will land — proportional font
	// makes "where am I in the line" otherwise tricky to spot. Each
	// keystroke resets the cursor to visible (so it doesn't blink in
	// the middle of typing); the cursor tick interval below toggles
	// it while idle.
	async updateChatInput(text: string): Promise<void> {
		if (this.state.screen !== 'chat-prompt') {
			// Still keep state in sync so returning to chat-prompt shows
			// whatever the phone last sent.
			this.state.chatDisplayedInput = text
			return
		}
		// STT mode toggles the input border at the empty↔filled boundary
		// (no border = "tap to record" affordance, border = "this is your
		// prompt"). The lightweight requestInputPush path only upgrades
		// content, not container properties — so when we cross the
		// boundary we need a full rebuild via pushChatPrompt to flip the
		// border. Text mode always has a border, so this branch is a
		// no-op there.
		const wasEmpty = !(this.state.chatDisplayedInput ?? '').length
		const nowEmpty = !text.length
		this.state.chatDisplayedInput = text
		this.cursorVisible = true
		this.startCursorTick()
		if (this.chatPromptInputMode === 'stt' && wasEmpty !== nowEmpty) {
			await this.pushChatPrompt()
			return
		}
		this.requestInputPush()
	}

	// Cursor blink: toggles cursorVisible every 500 ms while on
	// chat-prompt. Self-terminates when the user navigates away.
	private cursorTickHandle: ReturnType<typeof setInterval> | null = null
	private cursorVisible = true
	private startCursorTick(): void {
		if (this.cursorTickHandle != null) return
		this.cursorTickHandle = setInterval(() => {
			if (this.state.screen !== 'chat-prompt') {
				this.stopCursorTick()
				return
			}
			this.cursorVisible = !this.cursorVisible
			this.requestInputPush()
		}, 500)
	}
	private stopCursorTick(): void {
		if (this.cursorTickHandle != null) {
			clearInterval(this.cursorTickHandle)
			this.cursorTickHandle = null
		}
	}

	// Coalesce input + counter pushes. Both fast typing and the cursor
	// tick funnel through here. While one upgrade pair is in flight,
	// further requests just set a flag — when the current pair lands,
	// we re-read state and push the LATEST. Bounds the BLE queue depth
	// at 1 regardless of typing speed, so worst case the user sees
	// 2 round-trips of lag (current + queued-latest) instead of N.
	private inputPushRunning = false
	private inputPushRequested = false
	private requestInputPush(): void {
		this.inputPushRequested = true
		if (this.inputPushRunning) return
		this.inputPushRunning = true
		void (async () => {
			try {
				while (this.inputPushRequested) {
					this.inputPushRequested = false
					await this.pushChatInputAndCounter()
				}
			} finally {
				this.inputPushRunning = false
			}
		})()
	}

	// Compose + push the input + counter content. Used by both
	// updateChatInput (typing) and the cursor tick (idle blink).
	// Cursor uses a non-breaking space when off so the line height
	// stays consistent — bare ' ' is fine on the proportional font.
	private async pushChatInputAndCounter(): Promise<void> {
		const text = this.state.chatDisplayedInput ?? ''
		const hint = this.state.chatPromptHint
		// When STT mode posts a hint and the user has no draft yet,
		// show the static hint ("Tap to record" / "Listening…") instead
		// of the blinking cursor. The blink tick still fires every 500
		// ms but writes the same hint string each time, so the user
		// sees stable text rather than a flicker.
		const suppress = this.chatPromptCursorSuppressed
		const cursor = suppress ? '' : this.cursorVisible ? '|' : ' '
		const content = !text && hint ? hint : text + cursor
		const counter = this.chatCounterEnabled
			? (formatChatCounter(text) || ' ')
			: ' '
		try {
			await Promise.all([
				this.bridge.textContainerUpgrade(
					new TextContainerUpgrade({
						containerID: CHAT_INPUT_ID,
						containerName: 'chat-input',
						contentOffset: 0,
						contentLength: content.length,
						content,
					}),
				),
				this.bridge.textContainerUpgrade(
					new TextContainerUpgrade({
						containerID: CHAT_COUNTER_ID,
						containerName: 'chat-counter',
						contentOffset: 0,
						contentLength: counter.length,
						content: counter,
					}),
				),
			])
		} catch (err) {
			console.warn(`[chat] input upgrade failed: ${err instanceof Error ? err.message : err}`)
		}
	}

	// Lightweight stream-content update — used during token streaming
	// so each delta mutates only the stream container instead of
	// rebuilding the whole chat-prompt page (input region + counter
	// stay untouched). Falls back to setChatStream (full rebuild) if
	// not on chat-prompt.
	async setChatStreamLive(streamText: string): Promise<void> {
		this.state.chatStreamText = streamText
		this.state.chatStreamPageIndex = 0
		if (this.state.screen !== 'chat-prompt') {
			// Defer to the heavier path so other screens (chat-list,
			// chat-expanded) still re-render with the new content.
			await this.setChatStream(streamText)
			return
		}
		const content = truncBytes(streamText, STARTUP_TEXT_BYTES) || '(no content yet)'
		try {
			await this.bridge.textContainerUpgrade(
				new TextContainerUpgrade({
					containerID: CHAT_STREAM_ID,
					containerName: 'chat-stream',
					contentOffset: 0,
					contentLength: byteLength(content),
					content,
				}),
			)
		} catch (err) {
			console.warn(`[chat] stream upgrade failed: ${err instanceof Error ? err.message : err}`)
		}
	}

	// Async-mode thinking animation. Runs only while the user has set
	// per-session tokenRateMs to 0 — phone buffers tokens silently and
	// the glasses cycle through a hero animation on the stream
	// container so the user knows something is happening. Uses the
	// same textContainerUpgrade tick pattern as the busy indicator.
	private chatHeroTickHandle: ReturnType<typeof setInterval> | null = null
	startChatHero(): void {
		if (this.chatHeroTickHandle != null) return
		const dots = ['.', '..', '...']
		let tick = 0
		const update = () => {
			if (this.state.screen !== 'chat-prompt') return
			const content = `thinking${dots[tick % dots.length]}`
			tick += 1
			void this.bridge
				.textContainerUpgrade(
					new TextContainerUpgrade({
						containerID: CHAT_STREAM_ID,
						containerName: 'chat-stream',
						contentOffset: 0,
						contentLength: byteLength(content),
						content,
					}),
				)
				.catch(() => {})
		}
		update()
		this.chatHeroTickHandle = setInterval(update, BUSY_TICK_MS)
	}

	stopChatHero(): void {
		if (this.chatHeroTickHandle != null) {
			clearInterval(this.chatHeroTickHandle)
			this.chatHeroTickHandle = null
		}
	}

	// Phone wires a callback for the send action since phone holds the
	// draft string buffer. Glasses-side single tap on the chat-prompt
	// input region invokes this.
	private chatSendHandler: (() => void) | null = null
	setChatSendHandler(h: (() => void) | null): void {
		this.chatSendHandler = h
	}

	// Phone wires a callback for topic-index changes so its selectedIdx
	// + streamText useMemo can recompute when the user scrolls on the
	// glasses. Without this, glasses-side scroll moves the chat-list
	// marker visually but the preview content (driven by phone state)
	// stays stuck on the original prompt.
	private chatTopicChangeHandler: ((index: number) => void) | null = null
	setChatTopicChangeHandler(h: ((index: number) => void) | null): void {
		this.chatTopicChangeHandler = h
	}

	// Phone-side hook for "user left the chat surface entirely" — fired
	// when the glasses transition out of the last chat-* screen
	// (chat-sessions → menu via double-tap). Phone uses this to close
	// the chat detail pane so the webview stays in sync with the
	// glasses. The chat-list double-tap (which goes back to
	// chat-sessions) is intra-chat navigation and does NOT fire this.
	private chatLeftHandler: (() => void) | null = null
	setChatLeftHandler(h: (() => void) | null): void {
		this.chatLeftHandler = h
	}

	// Glasses → phone session-picker sync. Fires when the user clicks a
	// session row on the glasses chat-sessions screen so the phone can
	// open the matching chat-detail pane in lockstep. Mirrors the
	// existing chatLeftHandler pattern; both implement glasses↔phone
	// navigation unity. The handler is called with the picked session
	// id; the phone resolves it through useSessions() and switches its
	// pane state.
	private chatSessionPickedHandler: ((sessionId: string) => void) | null = null
	setChatSessionPickedHandler(h: ((sessionId: string) => void) | null): void {
		this.chatSessionPickedHandler = h
	}

	// chat-prompt input mode — pushed from the phone whenever the
	// active session's inputMode changes. Drives whether tap and
	// double-tap on chat-prompt fire the voice handlers below or
	// fall through to the legacy commit / chat-expanded behaviour.
	private chatPromptInputMode: 'text' | 'stt' = 'text'
	setChatPromptInputMode(mode: 'text' | 'stt'): void {
		this.chatPromptInputMode = mode
	}

	// Empty-state hint shown in the chat-prompt input region when the
	// user is in STT mode and there's no transcript yet. Phone updates
	// this from useEffect tracking sttState + draftText:
	//   idle  + empty draft → 'Tap to record'
	//   listening + empty   → 'Listening…'
	//   anything else       → null (cursor + content render normally)
	// Setting this re-renders chat-prompt if currently active so the
	// transition is immediate.
	async setChatPromptHint(hint: string | null): Promise<void> {
		const next = hint ?? undefined
		if (this.state.chatPromptHint === next) return
		this.state.chatPromptHint = next
		if (this.state.screen === 'chat-prompt') {
			await this.pushChatPrompt()
			this.notify()
		}
	}

	// Suppresses the blinking cursor in chat-prompt regardless of draft
	// state. Phone flips this on while STT is listening so the cursor
	// doesn't compete with the hint / interim-transcript flow — the
	// absence of cursor blink itself becomes the "still recording"
	// signal, mirroring the orange border + pulsing mic on the phone.
	// Cleared back to false when listening stops so the user sees the
	// cursor at the end of their locked-in transcript.
	private chatPromptCursorSuppressed = false
	async setChatPromptCursorSuppressed(suppressed: boolean): Promise<void> {
		if (this.chatPromptCursorSuppressed === suppressed) return
		this.chatPromptCursorSuppressed = suppressed
		if (this.state.screen === 'chat-prompt') {
			// pushChatInputAndCounter is the lightweight path that
			// handles cursor changes — no full rebuild needed since
			// nothing about the container properties shifts.
			await this.pushChatInputAndCounter()
		}
	}

	// Voice gestures on chat-prompt. Single-tap routes through
	// voiceTapHandler — phone reads its own STT state + draftText to
	// decide whether the tap means "start recording" / "pause" /
	// "commit". Double-tap routes through voiceDoubleTapHandler —
	// phone decides "clear & re-record" (transcript present) vs
	// "chat-expanded" (empty, default behaviour). Keeping the state
	// machine on the phone side keeps the controller simple — we
	// just route gestures to the right callback.
	private chatPromptVoiceTapHandler: (() => void) | null = null
	setChatPromptVoiceTapHandler(h: (() => void) | null): void {
		this.chatPromptVoiceTapHandler = h
	}
	private chatPromptVoiceDoubleTapHandler: (() => void) | null = null
	setChatPromptVoiceDoubleTapHandler(h: (() => void) | null): void {
		this.chatPromptVoiceDoubleTapHandler = h
	}

	// Glasses → phone CC permission decision sync. Fires when the user
	// commits a choice on chat-permission so the phone can dismiss its
	// overlay and ship the response over the WS in lockstep. Decision
	// matches the wire shape of cc-permission-response.
	private chatPermissionDecisionHandler:
		((requestId: string, decision: 'allow' | 'always-allow' | 'deny') => void)
		| null = null
	setChatPermissionDecisionHandler(
		h: ((requestId: string, decision: 'allow' | 'always-allow' | 'deny') => void) | null,
	): void {
		this.chatPermissionDecisionHandler = h
	}

	// Same shape for chat-choice. Empty string is the cancel signal —
	// the server-side prompt_user_choice tool already treats '' as a
	// user-cancelled choice, so the wire stays uniform across surfaces.
	private chatChoiceDecisionHandler:
		((requestId: string, choice: string) => void)
		| null = null
	setChatChoiceDecisionHandler(
		h: ((requestId: string, choice: string) => void) | null,
	): void {
		this.chatChoiceDecisionHandler = h
	}

	// Phone → glasses: open the hands-free permission screen. Captures
	// the current screen so we can return on commit / cancel. Idempotent
	// — calling twice in a row with the same requestId just refreshes
	// the title (the SDK rebuilds the page); a different requestId
	// overrides the previous one (the phone overlay does the same).
	async enterChatPermission(args: {
		requestId: string
		toolName: string
		input: unknown
	}): Promise<void> {
		// Only capture previous screen the first time — back-to-back
		// requests shouldn't make us forget the original surface.
		if (
			!this.state.chatPermissionRequest &&
			!this.state.chatChoiceRequest &&
			this.state.screen !== 'chat-permission' &&
			this.state.screen !== 'chat-choice'
		) {
			this.state.chatPreviousScreen = this.state.screen
		}
		this.state.chatPermissionRequest = {
			requestId: args.requestId,
			toolName: args.toolName,
			input: args.input,
		}
		this.state.chatPermissionIndex = 0
		this.state.uiHidden = false
		await this.pushChatPermission()
		this.notify()
	}

	async enterChatChoice(args: {
		requestId: string
		question: string
		options: string[]
	}): Promise<void> {
		if (
			!this.state.chatPermissionRequest &&
			!this.state.chatChoiceRequest &&
			this.state.screen !== 'chat-permission' &&
			this.state.screen !== 'chat-choice'
		) {
			this.state.chatPreviousScreen = this.state.screen
		}
		this.state.chatChoiceRequest = {
			requestId: args.requestId,
			question: args.question,
			options: args.options,
		}
		this.state.chatChoiceIndex = 0
		this.state.uiHidden = false
		await this.pushChatChoice()
		this.notify()
	}

	// Phone-driven dismissal — fires when the phone overlay commits
	// FIRST (faster tap, etc.) so the glasses surface clears in
	// lockstep without the user having to hit double-click on the
	// glasses to return.
	async leaveChatPermission(): Promise<void> {
		if (!this.state.chatPermissionRequest) return
		this.state.chatPermissionRequest = null
		this.state.chatPermissionIndex = 0
		await this.restorePreviousScreen()
	}

	async leaveChatChoice(): Promise<void> {
		if (!this.state.chatChoiceRequest) return
		this.state.chatChoiceRequest = null
		this.state.chatChoiceIndex = 0
		await this.restorePreviousScreen()
	}

	// 0/999 counter visibility on chat-prompt. Toggleable from the
	// phone's knobs banner; default true. When false, pushChatPrompt
	// renders without the counter container and updateChatInput skips
	// the counter upgrade.
	private chatCounterEnabled = true
	setChatCounterEnabled(enabled: boolean): void {
		this.chatCounterEnabled = enabled
		if (this.state.screen === 'chat-prompt') {
			void this.pushChatPrompt().then(() => this.notify())
		}
	}

	// Gesture handlers per screen.

	private handleChatListInput(et: OsEventTypeList) {
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			this.exitChat()
			return
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			void this.pushChatPrompt().then(() => this.notify())
			return
		}
		// Scroll changes the selected prompt. Phone owns streamText, so
		// fire chatTopicChangeHandler to push the new index back to the
		// phone — its setSelectedIdx triggers the streamText useMemo,
		// which then comes back via setChatTopics with the new content.
		if (et === OsEventTypeList.SCROLL_TOP_EVENT || et === OsEventTypeList.SCROLL_BOTTOM_EVENT) {
			const topics = this.state.chatTopics ?? []
			if (topics.length === 0) return
			const cur = this.state.chatTopicIndex ?? 0
			const next = et === OsEventTypeList.SCROLL_TOP_EVENT ? cur - 1 : cur + 1
			const clamped = Math.max(0, Math.min(next, topics.length - 1))
			if (clamped !== cur) {
				this.state.chatTopicIndex = clamped
				if (this.chatTopicChangeHandler) this.chatTopicChangeHandler(clamped)
				this.notify()
				void this.pushChatList()
			}
		}
	}

	private handleChatPromptInput(et: OsEventTypeList) {
		// STT mode hijacks the gesture set: tap and double-tap fire
		// voice handlers the phone decides how to interpret based on
		// current STT state + draftText. Phone owns the state machine,
		// controller just routes the gesture to the right handler.
		// Handlers may be null if the phone hasn't wired them yet
		// (mid-mount, or session toggle in flight) — fall through to
		// the legacy text-mode behaviour rather than swallowing the
		// gesture.
		if (this.chatPromptInputMode === 'stt') {
			if (et === OsEventTypeList.CLICK_EVENT && this.chatPromptVoiceTapHandler) {
				this.chatPromptVoiceTapHandler()
				return
			}
			if (et === OsEventTypeList.DOUBLE_CLICK_EVENT && this.chatPromptVoiceDoubleTapHandler) {
				this.chatPromptVoiceDoubleTapHandler()
				return
			}
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			// Don't fire send if there's no text. Phone-side onCommit
			// has the same guard but the closure can briefly carry a
			// stale draft after a clear; checking state.chatDisplayedInput
			// here is the authoritative source (mirrors the latest
			// updateChatInput from the phone).
			const text = (this.state.chatDisplayedInput ?? '').trim()
			if (!text) return
			if (this.chatSendHandler) this.chatSendHandler()
			return
		}
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			void this.pushChatExpanded().then(() => this.notify())
			return
		}
	}

	private handleChatExpandedInput(et: OsEventTypeList) {
		if (et === OsEventTypeList.CLICK_EVENT) {
			void this.pushChatPrompt().then(() => this.notify())
			return
		}
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			void this.pushChatList().then(() => this.notify())
			return
		}
		if (et === OsEventTypeList.SCROLL_TOP_EVENT || et === OsEventTypeList.SCROLL_BOTTOM_EVENT) {
			const fullText = this.state.chatStreamText ?? ''
			const pages = paginateBytes(fullText, STARTUP_TEXT_BYTES)
			const cur = this.state.chatStreamPageIndex ?? 0
			const direction = et === OsEventTypeList.SCROLL_TOP_EVENT ? -1 : 1
			const next = cur + direction
			if (next >= 0 && next < pages.length) {
				// Within current topic — page normally.
				this.state.chatStreamPageIndex = next
				void this.pushChatExpanded().then(() => this.notify())
				return
			}
			// At the boundary — overscroll into the next/prev topic if
			// there is one. Phone owns the topic content, so we bump
			// chatTopicIndex, fire chatTopicChangeHandler so the phone's
			// setSelectedIdx kicks in, and let the resulting setChatTopics
			// land us on the right page (chatExpandedJumpToLast for
			// backward overscroll, page 0 otherwise).
			const topics = this.state.chatTopics ?? []
			const topicIdx = this.state.chatTopicIndex ?? 0
			const newTopicIdx = topicIdx + direction
			if (newTopicIdx >= 0 && newTopicIdx < topics.length) {
				this.state.chatTopicIndex = newTopicIdx
				this.state.chatExpandedJumpToLast = direction < 0
				if (this.chatTopicChangeHandler) this.chatTopicChangeHandler(newTopicIdx)
			}
		}
	}

	// Root-menu list handler. Standard mode-menu pattern: scroll updates
	// menuTarget for the sysEvent fallback, click reads idx from the
	// listEvent (the SDK's selection cursor) and navigates. Double-
	// click closes the app via the SDK's confirm exit.
	private handleMenuList(et: OsEventTypeList, idx: number | undefined) {
		console.debug('[menu:event]', {
			et,
			etName: OsEventTypeList[et as unknown as number],
			idx,
			menuTarget: this.state.menuTarget,
			uiHidden: this.state.uiHidden,
		})
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			// shutDownPageContainer(1) shows the SDK's foreground exit
			// confirm popup; (0) would exit immediately. The popup
			// guards against a misfired double-tap killing the app.
			void this.bridge.shutDownPageContainer(1)
			return
		}
		if (
			et === OsEventTypeList.SCROLL_TOP_EVENT ||
			et === OsEventTypeList.SCROLL_BOTTOM_EVENT
		) {
			// Always repush so the user gets visible feedback on every
			// gesture. menuTarget tracks where the SDK cursor is so
			// sysEvent CLICKs (which don't carry idx) navigate to the
			// right target.
			const cur = this.state.menuTarget === 'notes' ? 1 : 0
			const next = this.resolveTargetIndex(et, idx, cur, 2)
			this.state.menuTarget = next === 1 ? 'notes' : 'chat'
			void this.pushMenu().then(() => this.notify())
			return
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			const cur = this.state.menuTarget === 'notes' ? 1 : 0
			const targetIndex = typeof idx === 'number' && Number.isFinite(idx)
				? Math.min(Math.max(idx, 0), 1)
				: cur
			const target: 'chat' | 'notes' = targetIndex === 0 ? 'chat' : 'notes'
			this.state.menuTarget = target
			this.state.uiHidden = false
			this.lastNavAt = Date.now()
			this.stopMenuTick()
			if (target === 'notes') {
				void this.pushNotes(true).then(() => this.notify())
				return
			}
			void this.pushChatSessions().then(() => this.notify())
		}
	}

	private exitChat() {
		// Double-tap from chat-list goes back up the chain to the
		// sessions picker, not all the way out to home. Chat state
		// stays cached so re-entering the same session lands instantly.
		// chatLeftHandler fires so the phone can close its chat detail
		// pane in lockstep — keeps the webview and the glasses in sync.
		if (this.chatLeftHandler) this.chatLeftHandler()
		void this.pushChatSessions().then(() => this.notify())
	}

	private async pushReading() {
		const item = this.currentItem()
		if (!item) return this.pushNotes()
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
		if (!item) return this.pushNotes()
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
		if (!item) return this.pushNotes()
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
		if (!item) return this.pushNotes()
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

	private async enterDocHome(serverId: string, projectId: string | undefined, folderId?: string) {
		const session = getSessionState(serverId)
		if (!session) return
		const allFiles = projectId ? getProjectFiles(serverId, projectId) : []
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
			void this.pushMenu().then(() => this.notify())
			return
		}
		if (et === OsEventTypeList.CLICK_EVENT) {
			const target = this.resolveIndex(idx, 0, 2)
			if (target === MODE_MENU_DOC) {
				void this.pushRemoteList().then(() => this.notify())
			} else {
				void this.pushNotes(true).then(() => this.notify())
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
				void this.pushNotes(true).then(() => this.notify())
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
		// Don't redraw under the soft-hide overlay — the new projects
		// will appear on the next restore tap.
		if (this.state.uiHidden) return
		if (this.state.screen === 'notes') {
			// Home renders projects (📡 rows) above notes. New projects
			// arriving from a doc-server connection have to repush home
			// here, otherwise they only appear on the next gesture.
			await this.pushNotes()
			this.notify()
			return
		}
		if (this.state.screen === 'remote-list') {
			await this.pushRemoteList()
			this.notify()
			return
		}
		if (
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
		// `label` is debug/log-only — not necessarily a Screen value
		// (e.g. the menu overlay renders without a Screen identity).
		label: string,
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
		if (this.state.uiHidden) return 2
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
		if (this.state.screen === 'chat-sessions') {
			return Math.max(1, getSessions().length)
		}
		return this.state.items.length + this.notesProjects().length
	}

	private listLabelsForScreen() {
		if (this.state.uiHidden) return listLabelsForMenu(this.state.menuTarget)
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
		if (this.state.screen === 'chat-sessions') {
			const ss = getSessions()
			return ss.length > 0
				? ss.map((s) => `  ${trunc(sanitize(s.title), ITEM_NAME_MAX)}`)
				: ['  (no chat sessions yet)']
		}
		return notesListLabels(this.state.items, this.notesProjectLabels())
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
		// Suppress list-event echo across a recent navigation. Same
		// guard handleSystem has — without it, a stale listEvent from
		// the original tap can land on the new screen mid-render and
		// auto-advance (e.g. menu CLICK → chat-sessions, then
		// the listEvent's idx=0 echo lands on chat-sessions and enters
		// the first session immediately).
		if (
			et === OsEventTypeList.CLICK_EVENT &&
			Date.now() - this.lastNavAt < 300
		) {
			console.debug('[nav:list-suppress-echo]', {
				screen: this.state.screen,
				containerName,
				idx,
				msSinceNav: Date.now() - this.lastNavAt,
			})
			return
		}
		// While soft-hidden, the menu list is the only valid
		// source. Route its events to handleMenuList; drop anything
		// else as stale.
		if (this.state.uiHidden) {
			if (containerName === 'menu' || containerName === undefined) {
				this.handleMenuList(et, idx)
			}
			return
		}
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
		if (this.state.screen === 'notes') this.handleNotesList(et, idx)
		else if (this.state.screen === 'qa-bank') this.handleQaBankList(et, idx)
		else if (this.state.screen === 'mode-menu') this.handleModeMenuList(et, idx)
		else if (this.state.screen === 'remote-list') this.handleRemoteListInput(et, idx)
		else if (this.state.screen === 'doc-home') this.handleDocHomeList(et, idx)
		else if (this.state.screen === 'chat-sessions') this.handleChatSessionsList(et, idx)
		else if (this.state.screen === 'chat-permission') this.handleChatPermissionList(et, idx)
		else if (this.state.screen === 'chat-choice') this.handleChatChoiceList(et, idx)
	}

	private handleNotesList(et: OsEventTypeList, idx: number | undefined) {
		const totalCount = this.state.items.length + this.notesProjects().length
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
			// Projects render first in the notes list (see notes-view.ts),
			// so indices below project count target a project; the
			// remainder map to notes by subtracting the project offset.
			const projects = this.notesProjects()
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
		// goes to the menu apart from a clock status row, and the
		// next single tap restores. Replaces the previous double-tap-
		// to-exit-app gesture; closing the app is now expected via the
		// Even Hub menu, not from inside Nutshell.
		if (et === OsEventTypeList.DOUBLE_CLICK_EVENT) {
			this.state.uiHidden = true
			void this.pushMenu().then(() => this.notify())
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
				void this.pushNotes(true).then(() => this.notify())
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
		// Same nav-echo guard as handleList / handleSystem.
		if (
			et === OsEventTypeList.CLICK_EVENT &&
			Date.now() - this.lastNavAt < 300
		) {
			return
		}
		// While soft-hidden, the menu list owns events. Any
		// text-channel event is stale (the menu is a list, no text
		// containers capture on this screen).
		if (this.state.uiHidden) return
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
		if (this.state.screen === 'chat-list') {
			// chat-list: only the preview pane is event-capturing; nav
			// list scrolls/clicks come through handleList.
			this.handleChatListInput(et)
			return
		}
		if (this.state.screen === 'chat-prompt') {
			// chat-prompt: only the input region is event-capturing.
			this.handleChatPromptInput(et)
			return
		}
		if (this.state.screen === 'chat-expanded') {
			this.handleChatExpandedInput(et)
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
		if (this.state.uiHidden) {
			console.debug('[menu:sysEvent-raw]', {
				eventType: evt.eventType,
				eventSource: evt.eventSource,
				normalizedEt: et,
				etName: et !== undefined
					? OsEventTypeList[et as unknown as number]
					: undefined,
			})
		}

		if (et === OsEventTypeList.FOREGROUND_ENTER_EVENT) {
			void this.renderCurrent()
			return
		}

		// Suppress sys-event echo of the click that just navigated. The
		// SDK can fire the same tap as both a listEvent (handled in
		// handleList) and a sysEvent — without this guard the residual
		// sysEvent CLICK lands on the new screen and auto-advances.
		if (
			et === OsEventTypeList.CLICK_EVENT &&
			Date.now() - this.lastNavAt < 300
		) {
			console.debug('[nav:sys-suppress-echo]', {
				screen: this.state.screen,
				msSinceNav: Date.now() - this.lastNavAt,
			})
			return
		}

		// While soft-hidden, route any sysEvent gesture to the menu
		// list handler (sysEvent doesn't carry idx, so we lean on the
		// internal menuTarget cursor for SCROLL → toggle and on it
		// again for CLICK → navigate-current-target).
		if (this.state.uiHidden) {
			if (
				et === OsEventTypeList.SCROLL_TOP_EVENT ||
				et === OsEventTypeList.SCROLL_BOTTOM_EVENT ||
				et === OsEventTypeList.CLICK_EVENT ||
				et === OsEventTypeList.DOUBLE_CLICK_EVENT
			) {
				this.handleMenuList(et, undefined)
			}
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
				this.state.screen === 'doc-home' ||
				this.state.screen === 'chat-sessions' ||
				this.state.screen === 'chat-permission' ||
				this.state.screen === 'chat-choice') &&
			(et === OsEventTypeList.SCROLL_TOP_EVENT ||
				et === OsEventTypeList.SCROLL_BOTTOM_EVENT ||
				et === OsEventTypeList.CLICK_EVENT)
		) {
			if (this.state.screen === 'mode-menu') this.handleModeMenuList(et, undefined)
			else if (this.state.screen === 'remote-list') this.handleRemoteListInput(et, undefined)
			else if (this.state.screen === 'doc-home') this.handleDocHomeList(et, undefined)
			else if (this.state.screen === 'chat-permission') this.handleChatPermissionList(et, undefined)
			else if (this.state.screen === 'chat-choice') this.handleChatChoiceList(et, undefined)
			else this.handleChatSessionsList(et, undefined)
			return
		}

		// Chat screens — scroll events on chat-list (preview pane scrolling)
		// and chat-expanded (page through stream content) come through as
		// system events, same shape as the list screens above.
		if (
			(this.state.screen === 'chat-list' ||
				this.state.screen === 'chat-prompt' ||
				this.state.screen === 'chat-expanded') &&
			(et === OsEventTypeList.SCROLL_TOP_EVENT ||
				et === OsEventTypeList.SCROLL_BOTTOM_EVENT ||
				et === OsEventTypeList.CLICK_EVENT)
		) {
			// chat-prompt added: SDK fires single-tap as sysEvent some
			// of the time (rest as textEvent, caught in handleText).
			// Without this branch, those sysEvent taps fell through to
			// the bottom double-click guard and were dropped — so
			// "single-tap to send" worked intermittently.
			if (this.state.screen === 'chat-list') this.handleChatListInput(et)
			else if (this.state.screen === 'chat-expanded') this.handleChatExpandedInput(et)
			else this.handleChatPromptInput(et)
			return
		}

		if (et !== OsEventTypeList.DOUBLE_CLICK_EVENT) return

		console.debug('[nav:sys-double-click]', {
			screen: this.state.screen,
			activeContainerName: this.activeContainerName,
			eventSource: evt.eventSource,
		})

		if (this.state.screen === 'notes') {
			// Soft-hide the on-glass display. Replaces the previous double-
			// tap-to-exit-app gesture; closing the app is now expected via
			// the Even Hub menu, not from inside Nutshell. Single tap on
			// the menu surface restores. (The duplicate patch in
			// handleNotesList was unreachable — the bridge fires home double-
			// tap as a system event, not a list event, so the system path
			// is the only one that matters.)
			this.state.uiHidden = true
			void this.pushMenu().then(() => this.notify())
			return
		}
		if (this.state.screen === 'mode-menu') {
			// Same — double-tap on the root menu hides the UI.
			this.state.uiHidden = true
			void this.pushMenu().then(() => this.notify())
			return
		}
		if (this.state.screen === 'chat-list') {
			this.handleChatListInput(et)
			return
		}
		if (this.state.screen === 'chat-prompt') {
			this.handleChatPromptInput(et)
			return
		}
		if (this.state.screen === 'chat-expanded') {
			this.handleChatExpandedInput(et)
			return
		}
		if (this.state.screen === 'chat-sessions') {
			this.handleChatSessionsList(et, undefined)
			return
		}
		if (this.state.screen === 'chat-permission') {
			this.handleChatPermissionList(et, undefined)
			return
		}
		if (this.state.screen === 'chat-choice') {
			this.handleChatChoiceList(et, undefined)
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
				void this.pushNotes(true).then(() => this.notify())
			}
			return
		}
		if (this.state.screen === 'overview') {
			if (this.state.docItem) {
				this.state.docItem = undefined
				void this.pushDocHome().then(() => this.notify())
			} else {
				void this.pushNotes(true).then(() => this.notify())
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
		if (this.state.screen === 'notes' && !this.state.uiHidden) {
			await this.pushNotes()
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

// Split a long stream of text into pages of at most `bytesPerPage`,
// breaking on whitespace where possible so words don't split across
// pages. Used by chat-expanded so the user can scroll through a
// long prompt + reply without exceeding the SDK's 999-byte upgrade
// budget on a single container content. Always returns at least one
// page (even if empty) so callers can index pages[0] safely.
function paginateBytes(text: string, bytesPerPage: number): string[] {
	if (!text) return ['']
	const pages: string[] = []
	let remaining = text
	while (remaining.length > 0) {
		const page = truncBytes(remaining, bytesPerPage)
		if (page.length >= remaining.length) {
			pages.push(page)
			break
		}
		// Try to back off to the last whitespace inside the page so we
		// don't split a word. If the page has no whitespace at all,
		// fall back to the byte-cut.
		let cut = page.length
		const ws = page.lastIndexOf(' ')
		if (ws > Math.floor(page.length * 0.6)) cut = ws
		pages.push(remaining.slice(0, cut))
		remaining = remaining.slice(cut).replace(/^\s+/, '')
	}
	return pages.length > 0 ? pages : ['']
}

// Compose the chat-list / chat-expanded body text for a single turn.
// Mirror of the phone-side ChatDetailPane's streamText useMemo so a
// session opened from the glasses sessions picker renders the same.
function streamTextForTurn(turn: { prompt?: string; reply?: string } | undefined): string {
	if (!turn) return ''
	const prompt = sanitize(turn.prompt ?? '').trim()
	const reply = sanitize(turn.reply ?? '').trim()
	// Two blank lines between prompt and reply so the user reads the
	// reply as clearly separate, not a continuation of their own
	// message. Mirror in ChatView's streamText useMemo on the phone.
	if (prompt && reply) return `> ${prompt}\n\n\n${reply}`
	if (prompt) return `> ${prompt}`
	return reply
}

// 0/999 counter content. Hidden (single space) until the user has
// typed more than one char so the counter doesn't sit there saying
// "1/999" the moment they touch the keyboard.
function formatChatCounter(input: string): string {
	const len = input.length
	if (len <= 1) return ''
	return `${len}/${STARTUP_TEXT_BYTES}`
}

// Shared label generator for the menu screen. No selection marker —
// the menu reads as two plain options ("chat" / "notes") with no
// visible indication of which is currently focused. Selection state
// still tracks internally via state.menuTarget so sysEvent CLICKs
// (which don't carry idx) navigate to the right target.
function listLabelsForMenu(_target: 'chat' | 'notes' | undefined): string[] {
	return ['chat', 'notes']
}

function formatMenuTime(_batteryLevel: number | undefined): string {
	return new Date().toLocaleTimeString([], {
		hour: '2-digit',
		minute: '2-digit',
		hour12: false,
	})
}
