import {
	type ChangeEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from 'react'
import {
	Card,
	Divider,
	Input,
	InputGroup,
	ListItem,
	SegmentedControl,
	Slider,
	StatusDot,
	Toggle,
} from 'even-toolkit/web'
import {
	IcCopy,
	IcEditCross,
	IcEditDisplayAdj,
	IcEditRedo,
	IcEditTrash,
	IcFeatHeadupAngle,
	IcFeatScan,
	IcGuideChevronDrillDown,
	IcGuideChevronDrillUp,
	IcStatusCheckmark,
	IcStatusEyeClosed,
	IcStatusEyeOpen,
	IcStatusGlasses,
} from 'even-toolkit/web/icons/svg-icons'
import { YellowButton } from '../components/YellowButton'
import { useAppCtx } from '../state/AppContext'
import { useAppBump } from '../state/store'
import {
	fetchModelPricing,
	fetchOpenRouterUsage,
	getApiKey,
	getOpenRouterModel,
	isOpenRouterModelDefault,
	setApiKey,
	setOpenRouterModel,
	type ModelRate,
	type UsageSummary,
} from '../client/client'
import {
	dismissOpenRouterError,
	useOpenRouterErrors,
} from '../state/openrouter-errors'
import {
	dismissServerError,
	useServerErrors,
} from '../state/server-errors'
import {
	consumeNavigationRequest,
	useNavigationRequest,
} from '../state/error-navigation'
import { ModelPickerDialog } from '../components/ModelPickerDialog'
import {
	CLAUDE_CODE_MODELS,
	ORPHAN_TTL_MAX,
	ORPHAN_TTL_MIN,
	getCCOrphanTtlMinutes,
	getClaudeCodeStatus,
	getDefaultClaudeCodeModel,
	setCCOrphanTtlMinutes,
	setDefaultClaudeCodeModel,
	updateClaudeSdk,
	type ClaudeCodeStatus,
	type SdkUpdateResult,
} from '../client/claude-code'
import {
	getTranscribeStatus,
	restartTranscribeDaemon,
	type TranscribeStatus,
} from '../client/transcribe'
import {
	WHISPER_MODELS,
	VAD_SILENCE_MAX_MS,
	VAD_SILENCE_MIN_MS,
	getAutoSendOnPause,
	getCloudFallbackEnabled,
	getTranscribeProvider,
	getVadSilenceMs,
	getWhisperModel,
	setAutoSendOnPause,
	setCloudFallbackEnabled,
	setTranscribeProvider,
	setVadSilenceMs,
	setWhisperModel,
	type TranscribeProvider,
} from '../client/transcribe-settings'
import {
	addDocServer,
	clearDocServer,
	getDocServer,
} from '../client/doc-registry'
import {
	connectServer,
	disconnectServer,
	getLlmCapableServer,
	getSessionState,
} from '../client/doc-session'
import {
	getHardPreferLocal,
	getLocalRetryCount,
	getUseServerLlm,
	setHardPreferLocal,
	setLocalRetryCount,
	setUseServerLlm,
} from '../client/server-llm'
import {
	CHARS_MAX,
	CHARS_MIN,
	CHAT_INPUT_HEIGHT_MAX,
	CHAT_INPUT_HEIGHT_MIN,
	getChatInputHeight,
	getIndentMode,
	getPreviewChars,
	getTopicChars,
	getTopicSplit,
	type IndentMode,
	setChatInputHeight,
	setIndentMode,
	setPreviewChars,
	setTopicChars,
	setTopicSplit,
	SPLIT_MAX,
	SPLIT_MIN,
	TOPIC_CHARS_MAX,
	TOPIC_CHARS_MIN,
} from '../client/glasses-layout'
import { parseConnectPayload, scanQrFromCamera } from '../qr-scanner'
import { installDebugConsole } from '../debug-console'
import { runReconcile } from '../App'
import { getAutoSync, peekServerLog, setAutoSync } from '../client/notes-sync'
import { listServerFeatures, restartServer } from '../client/diagnostics'
import { InfoPopover } from '../components/InfoPopover'
import { BugReportCard } from '../components/BugReportCard'
import { ConfirmDialog } from '../components/ConfirmDialog'
import {
	DirectionCalibrator,
	type CalibrationState,
	type ImuSample,
} from '../UI/head-gestures'

// Chevron used by the collapsible cards. Rotates 180° based on `open`.
// `text-text` (full foreground contrast) rather than `text-text-dim` so
// the icon stays clearly visible against `--color-surface` in both light
// and dark themes — text-dim's #8a7f72 sat just below comfortable
// readability on the dark surface.
function CollapseChevron({ open }: { open: boolean }) {
	return open ? (
		<IcGuideChevronDrillUp width={18} height={18} className="text-text" />
	) : (
		<IcGuideChevronDrillDown width={18} height={18} className="text-text" />
	)
}

// Tri-state status dot for the server header. Replaces the toolkit's
// binary StatusDot so we can paint:
//   connected → green   (positive)
//   updating  → yellow  (accent-warning) — when the persisted updating
//                                          flag is on (Bucket-2 wiring)
//   error     → red     (negative)
//   idle      → grey    (text-muted)
type ServerStateKind = 'connected' | 'updating' | 'error' | 'idle'

function ServerStateDot({ kind }: { kind: ServerStateKind }) {
	const color = (() => {
		switch (kind) {
			case 'connected':
				return 'var(--color-positive)'
			case 'updating':
				return 'var(--color-accent-warning)'
			case 'error':
				return 'var(--color-negative)'
			default:
				return 'var(--color-text-muted)'
		}
	})()
	// Connected → toolkit's slow pulse-dot (matches OpenRouter's StatusDot
	// pulse so all "live" indicators read the same way). Updating →
	// faster pulse. Error / idle → steady so the eye isn't drawn there.
	const animation = (() => {
		if (kind === 'connected') return 'animate-pulse-dot'
		if (kind === 'updating') return 'animate-pulse'
		return ''
	})()
	return (
		<span
			className={`size-2.5 rounded-full shrink-0 ${animation}`}
			style={{ background: color }}
			aria-hidden
		/>
	)
}

// ── OpenRouter API key ────────────────────────────────────────────────────────

function OpenRouterCard() {
	const [keyInput, setKeyInput] = useState('')
	const [savedKey, setSavedKey] = useState<string | null>(() => getApiKey())
	const [model, setModelState] = useState<string>(() => getOpenRouterModel())
	const [modelIsDefault, setModelIsDefault] = useState<boolean>(() =>
		isOpenRouterModelDefault(),
	)
	const [usage, setUsage] = useState<UsageSummary | null>(null)
	const [usageError, setUsageError] = useState<string | null>(null)
	const [usageLoading, setUsageLoading] = useState(false)
	const [rate, setRate] = useState<ModelRate | null>(null)
	const [pickerOpen, setPickerOpen] = useState(false)
	const [copied, setCopied] = useState(false)
	const errors = useOpenRouterErrors()

	// Auto-expand + pulse the most-recent error when the LoadingPopup's
	// "see settings for more detail" link sent the user here. The
	// pulse class is removed after the animation so it doesn't re-fire
	// on subsequent renders (state changes elsewhere on the card).
	const navRequest = useNavigationRequest()
	const [navTargetForOR, setNavTargetForOR] = useState(false)
	useEffect(() => {
		if (navRequest?.target !== 'openrouter') return
		setNavTargetForOR(true)
		consumeNavigationRequest()
		const t = window.setTimeout(() => setNavTargetForOR(false), 1500)
		return () => window.clearTimeout(t)
	}, [navRequest])

	const refreshUsage = useCallback(async (key: string | null) => {
		if (!key) {
			setUsage(null)
			setUsageError(null)
			return
		}
		setUsageLoading(true)
		setUsageError(null)
		try {
			const u = await fetchOpenRouterUsage(key)
			setUsage(u)
		} catch (err) {
			setUsage(null)
			setUsageError(err instanceof Error ? err.message : String(err))
		} finally {
			setUsageLoading(false)
		}
	}, [])

	useEffect(() => {
		void refreshUsage(savedKey)
	}, [savedKey, refreshUsage])

	// Pull pricing from the OpenRouter catalog whenever the saved key or
	// selected model changes. Catalog fetch is heavy (~300 entries) but
	// the browser caches it; this card's just a read.
	useEffect(() => {
		let cancelled = false
		if (!savedKey || !model) {
			setRate(null)
			return
		}
		void (async () => {
			try {
				const r = await fetchModelPricing(savedKey, model)
				if (!cancelled) setRate(r)
			} catch {
				if (!cancelled) setRate(null)
			}
		})()
		return () => {
			cancelled = true
		}
	}, [savedKey, model])

	// Re-sync from persistence on mount. The useState lazy initializer
	// runs once when the component first renders — if the OpenRouterCard
	// happened to mount before the bridge-backed persistence finished
	// hydrating (or if the value was set in a path the React tree didn't
	// observe), savedKey would stick at null and this card would render
	// the form even though a key is on disk. Cheap re-read fixes both.
	useEffect(() => {
		const key = getApiKey()
		if (key !== savedKey) setSavedKey(key)
		const m = getOpenRouterModel()
		if (m !== model) setModelState(m)
		const isDef = isOpenRouterModelDefault()
		if (isDef !== modelIsDefault) setModelIsDefault(isDef)
		// Empty deps: only on mount. Subsequent state changes flow
		// through the existing setters.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [])

	const onSave = useCallback(() => {
		setApiKey(keyInput)
		setKeyInput('')
		setSavedKey(getApiKey())
	}, [keyInput])

	const onClearKey = useCallback(() => {
		setApiKey('')
		setSavedKey(null)
		setUsage(null)
		setUsageError(null)
	}, [])

	const onPickModel = useCallback((picked: string) => {
		setOpenRouterModel(picked)
		setModelState(getOpenRouterModel())
		setModelIsDefault(isOpenRouterModelDefault())
		setPickerOpen(false)
	}, [])

	const onCopyKey = useCallback(async () => {
		if (!savedKey) return
		try {
			await navigator.clipboard?.writeText(savedKey)
			setCopied(true)
			setTimeout(() => setCopied(false), 1500)
		} catch {
			// no-op
		}
	}, [savedKey])

	return (
		<Card>
			{/* Title row — same layout regardless of saved/unsaved state. */}
			<div className="flex items-center gap-2 mb-2">
				<StatusDot connected={!!savedKey} />
				<span className="text-default-title text-text">OpenRouter API key</span>
				<InfoPopover title="OpenRouter API key">
					<p>
						Powers summaries and voice Q&amp;A when the server isn't running
						a local LLM. Start the server with{' '}
						<code className="font-mono text-[13px] bg-surface-light px-1.5 py-0.5 rounded">
							--ollama
						</code>{' '}
						to run locally; OpenRouter then becomes the fallback.
					</p>
					<p>
						Stored per-client (phone, extension) — keys don't sync. Rotate
						in both.
					</p>
				</InfoPopover>
				<a
					href="https://openrouter.ai/keys"
					target="_blank"
					rel="noreferrer noopener"
					className="ml-auto text-[13px] tracking-[-0.13px] text-text-dim hover:text-text"
				>
					Get a key ↗
				</a>
			</div>

			{savedKey ? (
				<>
					{/* Saved-key view: flat list of rows, one per concern, all
					    visible. Mirrors the server card's expanded panel
					    pattern. No collapsible — only one card on this side. */}
					<dl className="flex flex-col gap-3">
						<DetailRow
							label="Key"
							value={
								<div className="flex items-center gap-2 min-w-0">
									<span className="font-mono text-[13px] text-text truncate min-w-0 flex-1">
										{maskKey(savedKey)}
									</span>
									<CopyButton copied={copied} onClick={() => void onCopyKey()} />
									<IconBtn
										label="Remove key"
										onClick={onClearKey}
										icon={<IcEditCross width={14} height={14} />}
									/>
								</div>
							}
						/>
						<DetailRow
							label="Usage"
							value={
								<div className="flex items-center gap-2 min-w-0">
									<span className="text-[13px] text-text truncate min-w-0 flex-1">
										{usageLoading
											? 'Loading…'
											: usageError
												? 'Unavailable'
												: usage
													? formatUsage(usage)
													: '—'}
									</span>
									<IconBtn
										label="Refresh usage"
										onClick={() => void refreshUsage(savedKey)}
										icon={<IcEditRedo width={14} height={14} />}
									/>
								</div>
							}
						/>
						<DetailRow
							label="Rate"
							value={
								<span className="text-[13px] text-text truncate font-mono">
									{rate ? formatRate(rate) : '—'}
								</span>
							}
						/>
						<DetailRow
							label="Model"
							value={
								<div className="flex items-center gap-2 min-w-0">
									<span className="font-mono text-[13px] text-text truncate min-w-0 flex-1">
										{model}
										{modelIsDefault && (
											<span className="ml-2 text-[11px] text-text-dim font-normal tracking-normal">
												default
											</span>
										)}
									</span>
									<button
										type="button"
										onClick={() => setPickerOpen(true)}
										className="h-7 px-2 rounded-[6px] border border-border text-[12px] tracking-[-0.12px] text-text-dim hover:text-text hover:bg-surface-light transition-colors"
									>
										Change
									</button>
								</div>
							}
						/>
					</dl>

					{/* Error log — appears only when there's something to show.
					    Same inline-chevron pattern as the server card's
					    expanded section: tap the V to reveal full HTTP detail
					    below the row, X dismisses that entry. Capped at 5 in
					    the singleton; oldest drops first.
					    Most-recent row auto-expands + pulses red once when
					    the user arrived here via the LoadingPopup's "see
					    settings for more detail" link with target=openrouter. */}
					{errors.length > 0 && (
						<>
							<Divider className="my-3" />
							<div className="flex flex-col gap-1">
								<div className="text-[13px] text-text-dim tracking-[-0.13px] mb-1">
									Recent errors
								</div>
								{errors.map((e, i) => (
									<ErrorLogRow
										key={e.id}
										entry={e}
										onDismiss={dismissOpenRouterError}
										autoExpand={i === 0 && navTargetForOR}
										pulse={i === 0 && navTargetForOR}
									/>
								))}
							</div>
						</>
					)}
				</>
			) : (
				<InputGroup>
					<Input
						type="password"
						placeholder="sk-or-…"
						autoComplete="off"
						value={keyInput}
						onChange={(e) => setKeyInput(e.target.value)}
					/>
					<YellowButton
						onClick={onSave}
						disabled={!keyInput.trim()}
						tone={keyInput.trim() ? 'yellow' : 'auto'}
					>
						Save
					</YellowButton>
				</InputGroup>
			)}

			{pickerOpen && savedKey && (
				<ModelPickerDialog
					apiKey={savedKey}
					current={model}
					onClose={() => setPickerOpen(false)}
					onPick={onPickModel}
				/>
			)}
		</Card>
	)
}

function ErrorLogRow({
	entry,
	onDismiss,
	autoExpand = false,
	pulse = false,
}: {
	entry: { id: string; short: string; detail?: string }
	onDismiss: (id: string) => void
	autoExpand?: boolean
	pulse?: boolean
}) {
	const [open, setOpen] = useState(autoExpand)
	useEffect(() => {
		if (autoExpand) setOpen(true)
	}, [autoExpand])
	return (
		<div
			className={`flex flex-col rounded-[6px] px-1 py-0.5 ${pulse ? 'animate-pulse-once-negative' : ''}`}
		>
			<div className="flex items-center gap-2">
				<span className="text-[13px] text-negative tracking-[-0.13px] truncate flex-1">
					Error: {entry.short}
				</span>
				{entry.detail && (
					<button
						type="button"
						onClick={() => setOpen((v) => !v)}
						aria-label={open ? 'Hide details' : 'Show details'}
						title={open ? 'Hide details' : 'Show details'}
						className="size-7 inline-flex shrink-0 items-center justify-center rounded-[6px] text-text-dim hover:text-text hover:bg-surface-light transition-colors"
					>
						{open ? (
							<IcGuideChevronDrillUp width={14} height={14} />
						) : (
							<IcGuideChevronDrillDown width={14} height={14} />
						)}
					</button>
				)}
				<button
					type="button"
					onClick={() => onDismiss(entry.id)}
					aria-label="Dismiss"
					title="Dismiss"
					className="size-7 inline-flex shrink-0 items-center justify-center rounded-[6px] text-text-dim hover:text-negative hover:bg-negative-alpha transition-colors"
				>
					<IcEditCross width={14} height={14} />
				</button>
			</div>
			{open && entry.detail && (
				<pre className="mt-1 mb-1 rounded-[6px] bg-surface-light px-3 py-2 text-[12px] tracking-[-0.12px] text-text font-mono whitespace-pre-wrap break-words max-h-[200px] overflow-auto">
					{entry.detail}
				</pre>
			)}
		</div>
	)
}

function formatUsage(u: UsageSummary): string {
	const usage = typeof u.total_usage === 'number' ? u.total_usage : 0
	const total = typeof u.total_credits === 'number' ? u.total_credits : null
	const usd = (n: number) => `$${n.toFixed(2)}`
	if (total != null) return `${usd(usage)} of ${usd(total)}`
	return usd(usage)
}

function formatRate(r: ModelRate): string {
	if (r.promptPerToken === 0 && r.completionPerToken === 0) return 'Free'
	// OpenRouter prices in dollars per token; convert to $/1M tokens for
	// readability. Two decimals is the common rate display granularity
	// (matches OpenRouter's own UI).
	const perMillion = (n: number) => `$${(n * 1_000_000).toFixed(2)}`
	return `${perMillion(r.promptPerToken)}/M in · ${perMillion(r.completionPerToken)}/M out`
}

// ── Nutshell server (collapsible) ────────────────────────────────────────────

// LocalStorage flag — once the user dismisses the setup-hint dialog,
// we don't show it again. Re-shown automatically if they later disconnect
// AND haven't tapped "Don't show again" — but in practice once-per-install
// is fine.
const SETUP_HINT_DISMISSED = 'nutshell:setup-hint-dismissed'

function NutshellServerCard() {
	const { glassesApp, store } = useAppCtx()
	useAppBump(store)
	const [host, setHost] = useState('')
	const [key, setKey] = useState('')
	const [connectError, setConnectError] = useState<string | null>(null)
	const [scanning, setScanning] = useState(false)
	const [connecting, setConnecting] = useState(false)
	const [expanded, setExpanded] = useState(false)
	const [showKey, setShowKey] = useState(false)
	const [copied, setCopied] = useState<'ip' | 'key' | 'version' | null>(null)
	const [showSetupHint, setShowSetupHint] = useState(
		() => !localStorage.getItem(SETUP_HINT_DISMISSED) && !getDocServer(),
	)
	const serverErrors = useServerErrors()

	// Auto-expand + pulse the most-recent server error when the
	// LoadingPopup's "see settings for more detail" link routed here.
	// Also force the card to expand if it was collapsed so the user can
	// actually see what they navigated for.
	const navRequest = useNavigationRequest()
	const [navTargetForServer, setNavTargetForServer] = useState(false)
	useEffect(() => {
		if (navRequest?.target !== 'server') return
		setExpanded(true)
		setNavTargetForServer(true)
		consumeNavigationRequest()
		const t = window.setTimeout(() => setNavTargetForServer(false), 1500)
		return () => window.clearTimeout(t)
	}, [navRequest])

	const server = getDocServer()
	const session = server ? getSessionState(server.id) : null
	const sessionStatus = session?.status ?? 'idle'
	const llmServer = getLlmCapableServer()

	const onScan = useCallback(async () => {
		setScanning(true)
		setConnectError(null)
		try {
			const text = await scanQrFromCamera()
			if (!text) return
			const parsed = parseConnectPayload(text)
			if (!parsed) {
				setConnectError("QR didn't include a Nutshell URL with ?key=…")
				return
			}
			setHost(parsed.host)
			setKey(parsed.key)
		} catch (err) {
			setConnectError(err instanceof Error ? err.message : String(err))
		} finally {
			setScanning(false)
		}
	}, [])

	const onConnect = useCallback(async () => {
		const raw = host.trim().replace(/\/$/, '')
		const url = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`
		const trimmedKey = key.trim()
		if (!raw || !trimmedKey) return
		setConnecting(true)
		setConnectError(null)
		try {
			const healthRes = await fetch(`${url}/health`)
			if (!healthRes.ok) throw new Error(`Server returned ${healthRes.status}`)
			const health = (await healthRes.json()) as { ok: boolean; name: string }
			const entry = {
				id: crypto.randomUUID(),
				name: health.name || url,
				url,
				key: trimmedKey,
			}
			addDocServer(entry)
			setHost('')
			setKey('')
			void connectServer(entry, () => {
				store.bump()
				void glassesApp.onDocUpdate()
			})
			store.bump()
		} catch (err) {
			setConnectError(`Failed: ${err instanceof Error ? err.message : String(err)}`)
		} finally {
			setConnecting(false)
		}
	}, [host, key, glassesApp, store])

	const onDisconnect = useCallback(() => {
		if (!server) return
		disconnectServer(server.id)
		clearDocServer()
		setExpanded(false)
		store.bump()
		void glassesApp.onDocUpdate()
	}, [server, glassesApp, store])

	const copyToClipboard = useCallback(
		async (text: string, kind: 'ip' | 'key' | 'version') => {
			try {
				await navigator.clipboard?.writeText(text)
				setCopied(kind)
				setTimeout(() => setCopied((c) => (c === kind ? null : c)), 1500)
			} catch {
				// no-op — surface failure silently; user can still see the value
			}
		},
		[],
	)

	const llmLine = (() => {
		if (!llmServer) return 'No LLM'
		return llmServer.model || 'Available'
	})()

	const formValid = host.trim() && key.trim()

	return (
		<>
			<Card>
				{server ? (
					<>
						{/* Collapsed header row — tap toggles expand. The setup-hint
						    dialog already covers what the server is and how to start
						    it, so this row stays a pure status indicator. The dot
						    color carries the current state (green connected, yellow
						    updating, red error, grey otherwise); the "Connected"
						    subtitle row that used to live below the title was
						    redundant with the dot and got dropped. Errors still
						    surface via the subtitle when there's actionable detail. */}
						<button
							type="button"
							onClick={() => setExpanded((v) => !v)}
							className="w-full flex items-center justify-between gap-3 p-2 -m-2 rounded-[6px] hover:bg-surface-light transition-colors"
						>
							<div className="flex items-center gap-3 min-w-0">
								<ServerStateDot
									kind={
										sessionStatus === 'connected'
											? 'connected'
											: sessionStatus === 'error'
												? 'error'
												: 'idle'
									}
								/>
								<div className="min-w-0 text-left">
									<div className="text-[15px] tracking-[-0.15px] text-text truncate">
										{server.name}
										{session?.version && (
											<span
												className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded-[4px] text-[11px] font-mono tracking-normal align-middle bg-surface-light text-text-dim"
											>
												v{session.version}
											</span>
										)}
									</div>
									{sessionStatus === 'error' && (
										<div className="text-[12px] text-text-dim truncate">
											{`Error · ${session?.errorMessage ?? 'unreachable'}`}
										</div>
									)}
								</div>
							</div>
							<CollapseChevron open={expanded} />
						</button>

						{expanded && (
							<>
								<Divider className="my-3" />
								<dl className="flex flex-col gap-3">
									<DetailRow
										label="IP"
										value={
											<div className="flex items-center gap-2 min-w-0">
												<span className="font-mono text-[13px] text-text truncate min-w-0 flex-1">
													{server.url}
												</span>
												<CopyButton
													copied={copied === 'ip'}
													onClick={() => void copyToClipboard(server.url, 'ip')}
												/>
											</div>
										}
									/>
									<DetailRow
										label="API key"
										value={
											<div className="flex items-center gap-2 min-w-0">
												<span className="font-mono text-[13px] text-text truncate min-w-0 flex-1">
													{showKey ? server.key : maskKey(server.key)}
												</span>
												<IconBtn
													label={showKey ? 'Hide key' : 'Show key'}
													onClick={() => setShowKey((v) => !v)}
													icon={
														showKey ? (
															<IcStatusEyeClosed width={16} height={16} />
														) : (
															<IcStatusEyeOpen width={16} height={16} />
														)
													}
												/>
												<CopyButton
													copied={copied === 'key'}
													onClick={() => void copyToClipboard(server.key, 'key')}
												/>
											</div>
										}
									/>
									<DetailRow
										label="LLM"
										value={
											<span className="text-[13px] text-text">{llmLine}</span>
										}
									/>
									{(session?.version || session?.gitSha) && (
										<DetailRow
											label="Build"
											value={
												<div className="flex items-center gap-2 min-w-0">
													<span className="font-mono text-[13px] text-text truncate min-w-0 flex-1">
														{session.version ? `v${session.version}` : ''}
														{session.version && session.gitSha ? ' · ' : ''}
														{session.gitSha ?? ''}
													</span>
													<CopyButton
														copied={copied === 'version'}
														onClick={() => {
															const tag = [
																session.version ? `v${session.version}` : null,
																session.gitSha,
															].filter(Boolean).join(' · ')
															void copyToClipboard(tag, 'version')
														}}
													/>
												</div>
											}
										/>
									)}
								</dl>
								<AutoSyncToggle />
								{/* Wide destructive action — spans the card width so it
								    reads as the primary footer for the expanded panel.
								    For non-connected (error) state, falls back to a
								    smaller "Edit" button so the user can re-enter creds. */}
								{sessionStatus === 'connected' ? (
									<button
										type="button"
										onClick={onDisconnect}
										aria-label="Disconnect server"
										className="w-full mt-3 h-10 inline-flex items-center justify-center rounded-[6px] border border-negative text-negative hover:bg-negative-alpha transition-colors text-[15px] tracking-[-0.15px]"
									>
										Disconnect server
									</button>
								) : (
									<div className="flex justify-end gap-2 mt-3">
										<button
											type="button"
											onClick={onDisconnect}
											aria-label="Edit server"
											className="inline-flex items-center justify-center h-9 px-3 rounded-[6px] border border-border text-[15px] hover:bg-surface-light transition-colors"
											style={{ color: '#3b82f6' }}
										>
											Edit
										</button>
									</div>
								)}
							</>
						)}
					</>
				) : (
					<div className="flex flex-col gap-2">
						<Input
							type="text"
							placeholder="Server IP"
							value={host}
							onChange={(e) => setHost(e.target.value)}
						/>
						<Input
							type="text"
							placeholder="API key"
							autoComplete="off"
							value={key}
							onChange={(e) => setKey(e.target.value)}
						/>
						<div className="flex gap-2">
							<button
								type="button"
								onClick={onScan}
								disabled={scanning || connecting}
								aria-label="Scan QR"
								title="Scan QR"
								className="inline-flex items-center justify-center size-9 rounded-[6px] bg-surface-light text-text-dim hover:bg-surface-lighter hover:text-text transition-colors disabled:opacity-50"
							>
								<IcFeatScan width={18} height={18} />
							</button>
							<YellowButton
								onClick={onConnect}
								disabled={connecting || !formValid}
								tone={formValid ? 'yellow' : 'auto'}
								className="flex-1"
							>
								{connecting ? 'Connecting…' : 'Connect'}
							</YellowButton>
						</div>
						{connectError && (
							<div className="flex items-start justify-between gap-2 px-3 py-2 rounded-[6px] bg-surface border border-negative/40">
								<span className="text-[13px] text-negative tracking-[-0.13px] flex-1">
									{connectError}
								</span>
								<button
									type="button"
									onClick={() => setConnectError(null)}
									aria-label="Dismiss"
									className="size-6 inline-flex shrink-0 items-center justify-center rounded-[6px] text-negative hover:bg-negative-alpha"
								>
									<IcEditTrash width={12} height={12} />
								</button>
							</div>
						)}
					</div>
				)}

				<Divider className="my-3" />

				<LlmRoutingControls />

				{/* Server-side error log. Mirrors the OpenRouter card's
				    Recent errors block. Most-recent row auto-expands +
				    pulses red once when the LoadingPopup's "see settings
				    for more detail" link sent the user here with
				    target=server. */}
				{serverErrors.length > 0 && (
					<>
						<Divider className="my-3" />
						<div className="flex flex-col gap-1">
							<div className="text-[13px] text-text-dim tracking-[-0.13px] mb-1">
								Recent errors
							</div>
							{serverErrors.map((e, i) => (
								<ErrorLogRow
									key={e.id}
									entry={e}
									onDismiss={dismissServerError}
									autoExpand={i === 0 && navTargetForServer}
									pulse={i === 0 && navTargetForServer}
								/>
							))}
						</div>
					</>
				)}
			</Card>

			{showSetupHint && !server && (
				<SetupHintDialog
					onClose={() => setShowSetupHint(false)}
					onDontShowAgain={() => {
						localStorage.setItem(SETUP_HINT_DISMISSED, '1')
						setShowSetupHint(false)
					}}
				/>
			)}
		</>
	)
}

function CopyButton({
	copied,
	onClick,
}: {
	copied: boolean
	onClick: () => void
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			aria-label={copied ? 'Copied' : 'Copy'}
			title={copied ? 'Copied' : 'Copy'}
			className="size-7 inline-flex shrink-0 items-center justify-center rounded-[6px] hover:bg-surface-light transition-colors text-text-dim"
		>
			{copied ? (
				<IcStatusCheckmark width={16} height={16} className="text-positive" />
			) : (
				<IcCopy width={16} height={16} />
			)}
		</button>
	)
}

// Per-user setting that controls how the phone reconciles with the
// server on connect. Lives in the Server card because it's a sync-
// with-server preference (the only meaningful place to look for it).
//
//   ON  (default): server-only notes get fetched silently, with a
//                  brief 'Syncing…' overlay covering the fetch.
//   OFF          : the SyncDiscardFlow modal pops up and the user
//                  picks per-note between fetch and discard.
function AutoSyncToggle() {
	const [on, setOn] = useState(getAutoSync())
	const onChange = (next: boolean) => {
		setOn(next)
		setAutoSync(next)
	}
	return (
		<div className="mt-3 flex items-center justify-between gap-3">
			<div className="min-w-0">
				<div className="text-[14px] tracking-[-0.13px] text-text">Auto-sync</div>
				<div className="text-[12px] text-text-dim">
					Pull server-only notes silently on connect.
				</div>
			</div>
			<Toggle checked={on} onChange={onChange} />
		</div>
	)
}

function SetupHintDialog({
	onClose,
	onDontShowAgain,
}: {
	onClose: () => void
	onDontShowAgain: () => void
}) {
	return (
		<div
			className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-overlay"
			onClick={onClose}
		>
			<div
				className="w-full max-w-md rounded-[10px] bg-surface p-5 shadow-xl"
				onClick={(e) => e.stopPropagation()}
			>
				<h3 className="text-default-title text-text">Set up a Nutshell server</h3>
				<p className="text-[14px] text-text-dim tracking-[-0.14px] mt-2">
					Run a Nutshell server on your computer, then connect this phone to it.
				</p>
				<ol className="text-[15px] tracking-[-0.15px] text-text mt-3 space-y-2 list-decimal pl-4">
					<li>
						Clone the server from GitHub and start it:
						<pre className="font-mono text-[12px] bg-surface-light text-text px-2 py-1.5 rounded mt-1.5 whitespace-pre overflow-x-auto">
{`git clone https://github.com/double-r-squared/nutshell-server.git
cd nutshell-server
npm install
node bin/cli.js`}
						</pre>
					</li>
					<li>
						The terminal prints a QR code, an IP, and an API key.
					</li>
					<li>
						Tap{' '}
						<span className="inline-flex items-center justify-center align-[-3px] size-6 rounded-[4px] bg-surface-light text-text-dim">
							<IcFeatScan width={14} height={14} />
						</span>{' '}
						here, or paste the IP and key by hand.
					</li>
				</ol>
				<p className="text-[12px] text-text-muted tracking-[-0.12px] mt-3">
					Working in VS Code? Install the Nutshell extension to register
					each project with the server you just started — one row per
					project on the glasses.
				</p>
				<div className="flex justify-end gap-2 mt-4">
					<button
						type="button"
						onClick={onDontShowAgain}
						className="h-9 px-3 rounded-[6px] text-[13px] text-text-dim hover:text-text"
					>
						Don't show again
					</button>
					<button
						type="button"
						onClick={onClose}
						style={{ color: '#1a1a1a' }}
						className="h-9 px-4 rounded-[6px] bg-accent-warning text-[15px]"
					>
						Got it
					</button>
				</div>
			</div>
		</div>
	)
}

function DetailRow({
	label,
	value,
}: {
	label: string
	value: React.ReactNode
}) {
	return (
		<div className="flex items-start gap-3">
			<dt className="w-16 shrink-0 text-[13px] text-text-dim tracking-[-0.13px] pt-0.5">
				{label}
			</dt>
			<dd className="flex-1 min-w-0">{value}</dd>
		</div>
	)
}

function IconBtn({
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
			className="size-7 inline-flex shrink-0 items-center justify-center rounded-[6px] hover:bg-surface-light transition-colors text-text-dim"
		>
			{icon}
		</button>
	)
}

function maskKey(k: string): string {
	if (!k) return ''
	if (k.length <= 8) return '•'.repeat(k.length)
	return `••••${k.slice(-4)}`
}

// ── LLM routing — single SegmentedControl ────────────────────────────────────

type RoutingMode = 'off' | 'prefer' | 'hard'

function readRoutingMode(): RoutingMode {
	if (!getUseServerLlm()) return 'off'
	if (getHardPreferLocal()) return 'hard'
	return 'prefer'
}

function applyRoutingMode(mode: RoutingMode) {
	if (mode === 'off') {
		setUseServerLlm(false)
		setHardPreferLocal(false)
	} else if (mode === 'prefer') {
		setUseServerLlm(true)
		setHardPreferLocal(false)
	} else {
		setUseServerLlm(true)
		setHardPreferLocal(true)
	}
}

function LlmRoutingControls() {
	const { store } = useAppCtx()
	useAppBump(store)
	const [mode, setMode] = useState<RoutingMode>(() => readRoutingMode())
	// Track the raw input string so the user can clear/edit freely. The
	// previous controlled-by-number setup rejected any keystroke that left
	// the field temporarily invalid (empty string → parseInt NaN → no-op
	// → input snaps back to its prior value), making it impossible to
	// backspace from "5" to type a new digit.
	const [retryRaw, setRetryRaw] = useState(() => String(getLocalRetryCount()))
	const [orphanTtlRaw, setOrphanTtlRaw] = useState(() => String(getCCOrphanTtlMinutes()))

	const onModeChange = useCallback(
		(next: RoutingMode) => {
			setMode(next)
			applyRoutingMode(next)
			store.bump()
		},
		[store],
	)

	const onRetryChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
		const raw = e.target.value
		setRetryRaw(raw)
		// Persist whenever the input parses to a valid in-range number.
		// Out-of-range and empty inputs are tolerated in the field while
		// editing; onBlur snaps back to the last persisted value.
		const n = Number.parseInt(raw, 10)
		if (Number.isFinite(n) && n >= 0 && n <= 5) {
			setLocalRetryCount(n)
		}
	}, [])

	const onRetryBlur = useCallback(() => {
		// If the field is empty or out of range when focus leaves, snap
		// back to whatever's persisted so the input doesn't display
		// nonsense.
		const n = Number.parseInt(retryRaw, 10)
		if (!Number.isFinite(n) || n < 0 || n > 5) {
			setRetryRaw(String(getLocalRetryCount()))
		} else {
			setRetryRaw(String(n))
		}
	}, [retryRaw])

	// Same edit-tolerant pattern as retry: persist on every valid
	// in-range keystroke, snap back to the last persisted value on
	// blur if the field is left empty or out of bounds.
	const onOrphanTtlChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
		const raw = e.target.value
		setOrphanTtlRaw(raw)
		const n = Number.parseInt(raw, 10)
		if (Number.isFinite(n) && n >= ORPHAN_TTL_MIN && n <= ORPHAN_TTL_MAX) {
			setCCOrphanTtlMinutes(n)
		}
	}, [])

	const onOrphanTtlBlur = useCallback(() => {
		const n = Number.parseInt(orphanTtlRaw, 10)
		if (!Number.isFinite(n) || n < ORPHAN_TTL_MIN || n > ORPHAN_TTL_MAX) {
			setOrphanTtlRaw(String(getCCOrphanTtlMinutes()))
		} else {
			setOrphanTtlRaw(String(n))
		}
	}, [orphanTtlRaw])

	return (
		<div className="flex flex-col gap-3">
			<div>
				<div className="flex items-center gap-1 mb-2">
					<span className="text-[13px] text-text-dim tracking-[-0.13px]">
						Local LLM routing
					</span>
					<InfoPopover title="Local LLM routing">
						<p>
							Where AI calls run. Local = the server's Ollama (start with{' '}
							<code className="font-mono text-[13px] bg-surface-light px-1.5 py-0.5 rounded">
								--ollama
							</code>
							).
						</p>
						<p>
							<strong>Off</strong> — always OpenRouter.
						</p>
						<p>
							<strong>Prefer</strong> — local first, OpenRouter on failure.
						</p>
						<p>
							<strong>Strict</strong> — local only; fail if unreachable.
							Nothing leaves your machine.
						</p>
						<p>
							<strong>Retry limit</strong> — how many times to retry local
							on schema failure before giving up. Only matters with no
							OpenRouter fallback.
						</p>
						<p>
							<strong>Reconnect window</strong> — for Claude Code chats,
							how long the server holds an in-flight reply after the phone
							disconnects (screen off, app backgrounded, network blip). If
							you come back inside the window the live stream resumes where
							it left off; after it, the buffer is dropped — the completed
							turn is still on disk and the next chat-detail poll picks it
							up.
						</p>
					</InfoPopover>
				</div>
				<SegmentedControl
					className="flex w-full"
					size="small"
					options={[
						{ value: 'off', label: 'Off' },
						{ value: 'prefer', label: 'Prefer' },
						{ value: 'hard', label: 'Strict' },
					]}
					value={mode}
					onValueChange={(v) => onModeChange(v as RoutingMode)}
				/>
			</div>
			{/* Retry-limit row: bigger label sized to read as a peer of the
			    number input next to it, both vertically centered on the same
			    line. */}
			<div className="flex items-center justify-between gap-3">
				<span className="text-default-title text-text">Retry limit</span>
				<Input
					type="number"
					min={0}
					max={5}
					step={1}
					value={retryRaw}
					onChange={onRetryChange}
					onBlur={onRetryBlur}
					className="w-16 text-center"
				/>
			</div>
			{/* Reconnect window — Claude Code orphan-buffer TTL in minutes.
			    Server holds the in-flight chat-prompt buffer for this long
			    after a WS drops so a returning phone can resume the live
			    stream. After it, the buffer is dropped (the JSONL still
			    has the completed turn — chat-detail polling backfills it). */}
			<div className="flex items-center justify-between gap-3">
				<span className="text-default-title text-text">Reconnect window (min)</span>
				<Input
					type="number"
					min={ORPHAN_TTL_MIN}
					max={ORPHAN_TTL_MAX}
					step={1}
					value={orphanTtlRaw}
					onChange={onOrphanTtlChange}
					onBlur={onOrphanTtlBlur}
					className="w-16 text-center"
				/>
			</div>
		</div>
	)
}

// ── Claude Code ───────────────────────────────────────────────────────────────

// Settings card for the server-hosted Claude Code integration. v1
// surface area is intentionally small: server status (installed +
// authenticated check) and the default model used when a session
// doesn't override. Per-session overrides land via Session.model;
// future polish lands the read-only-tools-list editor here too.
function ClaudeCodeCard() {
	const [expanded, setExpanded] = useState(false)
	const [status, setStatus] = useState<ClaudeCodeStatus | null | 'loading'>('loading')
	const [defaultModel, setDefaultModelState] = useState<string | undefined>(() => getDefaultClaudeCodeModel())
	const [updating, setUpdating] = useState(false)
	const [updateResult, setUpdateResult] = useState<SdkUpdateResult | null>(null)
	const [confirmUpdateOpen, setConfirmUpdateOpen] = useState(false)

	// Probe on mount so the header status dot is accurate even before
	// the user opens the card; re-probe on each expand so opening it
	// after a server reinstall shows fresh state.
	useEffect(() => {
		let cancelled = false
		void (async () => {
			const s = await getClaudeCodeStatus()
			if (!cancelled) setStatus(s)
		})()
		return () => { cancelled = true }
	}, [expanded])

	const onPickModel = (id: string | undefined) => {
		setDefaultModelState(id)
		setDefaultClaudeCodeModel(id)
	}

	const usable = status && status !== 'loading' && status.installed && status.authenticated
	const sdkVersion = status && status !== 'loading' ? status.sdkVersion : null

	// Update SDK — runs npm install + hot-restart on the server. Long-
	// running (~30-60s); the WS will briefly disconnect during the
	// restart and reconnect automatically. Confirms first via the
	// app's ConfirmDialog so the prompt matches the rest of the app's
	// modal chrome (instead of the native iOS confirm popup).
	const onUpdateSdk = useCallback(() => {
		if (updating) return
		setConfirmUpdateOpen(true)
	}, [updating])
	const onConfirmUpdate = useCallback(async () => {
		setConfirmUpdateOpen(false)
		setUpdating(true)
		setUpdateResult(null)
		try {
			const result = await updateClaudeSdk()
			setUpdateResult(result)
			// Re-probe status after a short delay so the header badge
			// picks up the new version once the server's restart
			// finishes.
			window.setTimeout(async () => {
				const fresh = await getClaudeCodeStatus()
				setStatus(fresh)
			}, 4_000)
		} finally {
			setUpdating(false)
		}
	}, [])

	return (
		<>
		<Card>
			<button
				type="button"
				onClick={() => setExpanded(!expanded)}
				className="w-full flex items-center justify-between gap-3 px-1 py-1 text-left"
				aria-expanded={expanded}
			>
				<div className="flex items-center gap-2">
					{status && status !== 'loading' && (
						<StatusDot connected={!!usable} />
					)}
					<span className="text-default-title text-text">Claude Code</span>
					{sdkVersion && (
						<span
							className="ml-1 inline-flex items-center px-1.5 py-0.5 rounded-[4px] text-[11px] font-mono tracking-normal align-middle bg-surface-light text-text-dim"
						>
							v{sdkVersion}
						</span>
					)}
				</div>
				<CollapseChevron open={expanded} />
			</button>
			{expanded && (
				<div className="flex flex-col gap-3 pt-2">
					<div className="text-[12px] text-text-dim">
						{status === 'loading' ? (
							<span>Checking server…</span>
						) : !status ? (
							<span className="text-negative">No server connected.</span>
						) : !status.installed ? (
							<span className="text-negative">
								SDK not installed. <span className="font-mono text-text-dim">npm i</span> in the server directory.
							</span>
						) : !status.authenticated ? (
							<span className="text-negative">
								No <span className="font-mono">~/.claude/projects</span> directory. Run <span className="font-mono">claude</span> once on the server.
							</span>
						) : (
							<span className="text-positive">
								SDK ready
								{status.claudePath ? (
									<span className="text-text-dim font-mono"> · {status.claudePath}</span>
								) : null}
							</span>
						)}
					</div>

					{/* Update SDK — runs npm install + restart on the server.
					    Only meaningful when the SDK is already installed; if
					    not, the user needs to do an initial install separately
					    (the npm i hint above covers that case). */}
					{status && status !== 'loading' && status.installed && (
						<div className="flex flex-col gap-1.5">
							<button
								type="button"
								onClick={onUpdateSdk}
								disabled={updating}
								className="inline-flex items-center justify-center h-9 px-4 rounded-[6px] text-[13px] tracking-[-0.13px] font-medium bg-surface-light text-text hover:bg-surface-lighter transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
							>
								{updating ? 'Updating…' : 'Update SDK'}
							</button>
							{updateResult && updateResult.ok && (
								<div className="text-[11px] text-positive">
									Updated{updateResult.before && updateResult.after
										? ` from v${updateResult.before} → v${updateResult.after}`
										: ''}
									{updateResult.restarted ? ' · server restarting' : ''}
								</div>
							)}
							{updateResult && !updateResult.ok && (
								<div className="text-[11px] text-negative">
									Update failed: {updateResult.error ?? 'unknown error'}
								</div>
							)}
						</div>
					)}

					<Divider />

					<div className="flex flex-col gap-2">
						<div className="text-[12px] text-text-dim">
							Default model — sessions without an override use this.
						</div>
						<div className="flex flex-col gap-1.5">
							<ModelRow
								id={undefined}
								label="Auto (SDK default)"
								hint="Let Claude Code pick"
								selected={!defaultModel}
								onSelect={() => onPickModel(undefined)}
							/>
							{CLAUDE_CODE_MODELS.map((m) => (
								<ModelRow
									key={m.id}
									id={m.id}
									label={m.label}
									hint={m.hint}
									selected={defaultModel === m.id}
									onSelect={() => onPickModel(m.id)}
								/>
							))}
						</div>
					</div>
				</div>
			)}
		</Card>
		<ConfirmDialog
			open={confirmUpdateOpen}
			title="Update Claude Agent SDK?"
			message="Installs the latest version on the server and restarts it. Connected clients reconnect automatically. Takes ~30–60 seconds."
			confirmLabel="Update"
			onCancel={() => setConfirmUpdateOpen(false)}
			onConfirm={() => void onConfirmUpdate()}
		/>
		</>
	)
}

function ModelRow({
	id: _id,
	label,
	hint,
	selected,
	onSelect,
}: {
	id: string | undefined
	label: string
	hint: string
	selected: boolean
	onSelect: () => void
}) {
	return (
		<button
			type="button"
			onClick={onSelect}
			className={`flex items-center justify-between gap-2 rounded-[6px] px-3 py-2 text-left transition-colors ${
				selected
					? 'bg-surface-light border border-accent'
					: 'border border-transparent hover:bg-surface-light'
			}`}
		>
			<div className="min-w-0">
				<div className="text-[13px] text-text">{label}</div>
				<div className="text-[11px] text-text-dim">{hint}</div>
			</div>
			{selected && (
				<IcStatusCheckmark width={14} height={14} className="text-accent shrink-0" />
			)}
		</button>
	)
}

// ── Voice-to-text ─────────────────────────────────────────────────────────────
//
// Settings card for the server-hosted faster-whisper STT. Mirrors the
// ClaudeCodeCard shape — collapsible header with status dot, status row
// at the top of the body, then the user's preferences. Per the
// max-control rule, we expose every plausible knob (provider preference,
// cloud fallback, model size, VAD silence threshold, auto-send-on-pause)
// rather than picking unilaterally — defaults pick the safest path
// (server-only, manual send, base model) and users dial in from there.

function VoiceToTextCard() {
	const [expanded, setExpanded] = useState(false)
	const [status, setStatus] = useState<TranscribeStatus | 'loading'>('loading')

	const [provider, setProviderState] = useState<TranscribeProvider>(() => getTranscribeProvider())
	const [cloudFallback, setCloudFallbackState] = useState<boolean>(() => getCloudFallbackEnabled())
	const [model, setModelState] = useState<string | undefined>(() => getWhisperModel())
	const [vadSilence, setVadSilenceState] = useState<number>(() => getVadSilenceMs())
	const [autoSend, setAutoSendState] = useState<boolean>(() => getAutoSendOnPause())
	// "Applied" tracks the model that's actually loaded in the server
	// daemon. We don't know this from the wire (the daemon doesn't echo
	// back its current model), so we initialize from the persisted local
	// setting on first mount — that's the model that was running last
	// time the user applied a change. Anything the user picks afterward
	// becomes "pending" until the apply button confirms with the server.
	const [appliedModel, setAppliedModel] = useState<string | undefined>(() => getWhisperModel())
	const [applying, setApplying] = useState(false)
	const [applyError, setApplyError] = useState<string | null>(null)
	const [applySuccess, setApplySuccess] = useState(false)

	// Probe on mount so the header dot reflects server state without
	// needing to expand the card first; re-probe on each expand for
	// freshness if the user reinstalled the server in between.
	useEffect(() => {
		let cancelled = false
		void (async () => {
			const s = await getTranscribeStatus()
			if (!cancelled) setStatus(s)
		})()
		return () => { cancelled = true }
	}, [expanded])

	const onPickProvider = (v: TranscribeProvider) => {
		setProviderState(v)
		setTranscribeProvider(v)
	}
	const onToggleCloudFallback = () => {
		const next = !cloudFallback
		setCloudFallbackState(next)
		setCloudFallbackEnabled(next)
	}
	const onPickModel = (id: string | undefined) => {
		setModelState(id)
		setWhisperModel(id)
		setApplyError(null)
		setApplySuccess(false)
	}
	const onApplyModel = async () => {
		if (applying) return
		setApplying(true)
		setApplyError(null)
		setApplySuccess(false)
		try {
			await restartTranscribeDaemon()
			setAppliedModel(model)
			setApplySuccess(true)
			// Auto-clear the success badge after a beat so the apply
			// button doesn't read "Applied" forever — feedback is
			// transient, the disabled state (pending === applied) is
			// the durable signal.
			window.setTimeout(() => setApplySuccess(false), 2400)
		} catch (err) {
			setApplyError(err instanceof Error ? err.message : String(err))
		} finally {
			setApplying(false)
		}
	}
	const modelDirty = model !== appliedModel
	const onVadChange = (v: number) => {
		setVadSilenceState(v)
		setVadSilenceMs(v)
	}
	const onToggleAutoSend = () => {
		const next = !autoSend
		setAutoSendState(next)
		setAutoSendOnPause(next)
	}

	const usable = status !== 'loading' && status.connected && status.available

	return (
		<Card>
			<button
				type="button"
				onClick={() => setExpanded(!expanded)}
				className="w-full flex items-center justify-between gap-3 px-1 py-1 text-left"
				aria-expanded={expanded}
			>
				<div className="flex items-center gap-2">
					{status !== 'loading' && (
						<StatusDot connected={!!usable} />
					)}
					<span className="text-default-title text-text">Voice-to-text</span>
				</div>
				<CollapseChevron open={expanded} />
			</button>
			{expanded && (
				<div className="flex flex-col gap-3 pt-2">
					<div className="text-[12px] text-text-dim">
						{status === 'loading' ? (
							<span>Checking server…</span>
						) : !status.connected ? (
							<span className="text-negative">No server connected.</span>
						) : !status.available ? (
							<span className="text-negative">
								Server doesn't have transcribe configured. Run{' '}
								<span className="font-mono">bash scripts/install-updater.sh --reinstall --with-stt</span>{' '}
								on the server.
							</span>
						) : (
							<span className="text-positive">Server ready · faster-whisper available</span>
						)}
					</div>

					<Divider />

					<div className="flex flex-col gap-2">
						<div className="text-[12px] text-text-dim">Provider preference</div>
						<div className="flex flex-col gap-1.5">
							<ProviderRow
								id="auto"
								label="Auto"
								hint="Server first, cloud fallback if enabled"
								selected={provider === 'auto'}
								onSelect={() => onPickProvider('auto')}
							/>
							<ProviderRow
								id="server"
								label="Server only"
								hint="Local faster-whisper. Fail if server is down."
								selected={provider === 'server'}
								onSelect={() => onPickProvider('server')}
							/>
							<ProviderRow
								id="cloud"
								label="Cloud only"
								hint="OpenRouter Whisper. Always available, per-minute cost."
								selected={provider === 'cloud'}
								onSelect={() => onPickProvider('cloud')}
							/>
						</div>
					</div>

					{provider === 'auto' && (
						<>
							<Divider />
							<ToggleRow
								label="Allow cloud fallback"
								hint="Use OpenRouter Whisper when the server is unreachable"
								checked={cloudFallback}
								onToggle={onToggleCloudFallback}
							/>
						</>
					)}

					{provider !== 'cloud' && (
						<>
							<Divider />
							<div className="flex flex-col gap-2">
								<div className="text-[12px] text-text-dim">
									Whisper model — server downloads on first use
								</div>
								<div
									className={`flex flex-col gap-1.5 transition-opacity ${applying ? 'opacity-50 pointer-events-none' : ''}`}
									aria-disabled={applying}
								>
									<ProviderRow
										id={undefined}
										label="Base (default)"
										hint="~140MB · realtime · good for dictation"
										selected={!model}
										onSelect={() => onPickModel(undefined)}
									/>
									{WHISPER_MODELS.filter((m) => m.id !== 'base').map((m) => (
										<ProviderRow
											key={m.id}
											id={m.id}
											label={m.label}
											hint={m.hint}
											selected={model === m.id}
											onSelect={() => onPickModel(m.id)}
										/>
									))}
								</div>
								{/* Apply button — only the daemon-restart endpoint
								    actually swaps the model server-side. Disabled
								    when the picker matches what's already loaded
								    (no work to do) and when a previous request is
								    still in flight (one-at-a-time). The status
								    line below the button surfaces success / error
								    so the user has a clear "did it land?" signal
								    before they try recording again. */}
								<button
									type="button"
									onClick={onApplyModel}
									disabled={applying || !modelDirty || !usable}
									className="mt-1 inline-flex items-center justify-center gap-2 h-9 px-4 rounded-[6px] text-[13px] tracking-[-0.13px] font-medium bg-accent text-on-accent transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
								>
									{applying
										? 'Reloading daemon…'
										: modelDirty
										? 'Apply model change'
										: applySuccess
										? 'Applied'
										: 'Up to date'}
								</button>
								{applyError && (
									<div className="text-[11px] text-negative">
										Restart failed: {applyError}
									</div>
								)}
								{!applyError && applySuccess && (
									<div className="text-[11px] text-positive">
										Daemon reloaded — next dictation uses the new model.
									</div>
								)}
								<div className="text-[11px] text-text-muted italic">
									Switching models reboots the server's STT daemon; any
									in-flight dictation aborts.
								</div>
							</div>
						</>
					)}

					<Divider />

					<div className="flex flex-col gap-2">
						<div className="flex items-center justify-between gap-2">
							<div className="text-[12px] text-text-dim">VAD silence threshold</div>
							<div className="text-[11px] text-text-dim tabular-nums">
								{vadSilence === 0 ? 'off' : `${(vadSilence / 1000).toFixed(1)}s`}
							</div>
						</div>
						<Slider
							value={vadSilence}
							onChange={onVadChange}
							min={VAD_SILENCE_MIN_MS}
							max={VAD_SILENCE_MAX_MS}
							step={100}
						/>
						<div className="text-[11px] text-text-muted">
							Auto-pause after this much silence. 0 disables; manual single-tap pause always works.
						</div>
					</div>

					<Divider />

					<ToggleRow
						label="Auto-send on pause"
						hint="When VAD pauses, commit the prompt instead of waiting for confirm"
						checked={autoSend}
						onToggle={onToggleAutoSend}
					/>
				</div>
			)}
		</Card>
	)
}

function ProviderRow({
	id: _id,
	label,
	hint,
	selected,
	onSelect,
}: {
	id: string | undefined
	label: string
	hint: string
	selected: boolean
	onSelect: () => void
}) {
	return (
		<button
			type="button"
			onClick={onSelect}
			className={`flex items-center justify-between gap-2 rounded-[6px] px-3 py-2 text-left transition-colors ${
				selected
					? 'bg-surface-light border border-accent'
					: 'border border-transparent hover:bg-surface-light'
			}`}
		>
			<div className="min-w-0">
				<div className="text-[13px] text-text">{label}</div>
				<div className="text-[11px] text-text-dim">{hint}</div>
			</div>
			{selected && (
				<IcStatusCheckmark width={14} height={14} className="text-accent shrink-0" />
			)}
		</button>
	)
}

function ToggleRow({
	label,
	hint,
	checked,
	onToggle,
}: {
	label: string
	hint: string
	checked: boolean
	onToggle: () => void
}) {
	return (
		<button
			type="button"
			onClick={onToggle}
			className="flex items-center justify-between gap-3 rounded-[6px] px-1 py-1 text-left hover:bg-surface-light transition-colors"
		>
			<div className="min-w-0">
				<div className="text-[13px] text-text">{label}</div>
				<div className="text-[11px] text-text-dim">{hint}</div>
			</div>
			<Toggle checked={checked} onChange={onToggle} />
		</button>
	)
}

// ── Glasses layout ────────────────────────────────────────────────────────────

const LAYOUT_REPUSH_DELAY_MS = 300

function LayoutCard() {
	const { glassesApp } = useAppCtx()
	const [expanded, setExpanded] = useState(true)
	const [indent, setIndent] = useState<IndentMode>(() => getIndentMode())
	const [split, setSplit] = useState<number>(() => getTopicSplit())
	const [topicChars, setTopicCharsLocal] = useState<number>(() => getTopicChars())
	const [chars, setChars] = useState<number>(() => getPreviewChars())
	const [chatInputHeight, setChatInputHeightLocal] = useState<number>(() => getChatInputHeight())

	// Trailing-edge debounce: every control change reschedules a single
	// pending repush. Avoids flooding the bridge with mid-drag pushes
	// while still feeling responsive once the user releases. 300 ms is
	// short enough that a single tap-and-release feels immediate but
	// long enough to coalesce a continuous slider drag.
	const pushTimer = useRef<number | null>(null)
	const schedulePush = useCallback(() => {
		if (pushTimer.current != null) clearTimeout(pushTimer.current)
		pushTimer.current = window.setTimeout(() => {
			void glassesApp.repush()
			pushTimer.current = null
		}, LAYOUT_REPUSH_DELAY_MS)
	}, [glassesApp])
	useEffect(() => {
		return () => {
			if (pushTimer.current != null) clearTimeout(pushTimer.current)
		}
	}, [])

	const onIndentChange = useCallback(
		(next: IndentMode) => {
			setIndent(next)
			setIndentMode(next)
			schedulePush()
		},
		[schedulePush],
	)

	const onSplitChange = useCallback(
		(next: number) => {
			setSplit(next)
			setTopicSplit(next)
			schedulePush()
		},
		[schedulePush],
	)

	const onTopicCharsChange = useCallback(
		(next: number) => {
			setTopicCharsLocal(next)
			setTopicChars(next)
			schedulePush()
		},
		[schedulePush],
	)

	const onCharsChange = useCallback(
		(next: number) => {
			setChars(next)
			setPreviewChars(next)
			schedulePush()
		},
		[schedulePush],
	)

	const onChatInputHeightChange = useCallback(
		(next: number) => {
			setChatInputHeightLocal(next)
			setChatInputHeight(next)
			schedulePush()
		},
		[schedulePush],
	)

	return (
		<Card>
			<div className="flex items-center justify-between mb-2">
				<div className="flex items-center gap-1.5">
					<span className="text-default-title text-text">Glasses layout</span>
					<InfoPopover title="Glasses layout">
						<p>
							Tunes long-form rendering. Pushes to the glasses automatically.
						</p>
						<p>
							<strong>Topic column width</strong> — chapter list width on
							overview. Wider fits more heading, shrinks preview.
						</p>
						<p>
							<strong>Preview chars</strong> — cap before truncation. Dial
							down if the preview overflows.
						</p>
						<p>
							<strong>Indent</strong> — doc-home file list. Auto indents
							under folders; Flat is flush.
						</p>
					</InfoPopover>
				</div>
				<button
					type="button"
					onClick={() => setExpanded((v) => !v)}
					aria-label={expanded ? 'Collapse' : 'Expand'}
					className="size-7 inline-flex items-center justify-center rounded-[6px] hover:bg-surface-light transition-colors"
				>
					<CollapseChevron open={expanded} />
				</button>
			</div>
			{expanded && (
				<div className="flex flex-col gap-3">
					<div>
						<div className="flex items-center justify-between mb-2">
							<span className="text-[13px] text-text-dim tracking-[-0.13px]">
								Topic column width
							</span>
							<span className="text-[13px] text-text-dim font-mono">
								{split} px
							</span>
						</div>
						<Slider
							min={SPLIT_MIN}
							max={SPLIT_MAX}
							step={4}
							value={split}
							onChange={onSplitChange}
						/>
					</div>
					<div>
						<div className="flex items-center justify-between mb-2">
							<span className="text-[13px] text-text-dim tracking-[-0.13px]">
								Topic chars
							</span>
							<span className="text-[13px] text-text-dim font-mono">
								{topicChars}
							</span>
						</div>
						<Slider
							min={TOPIC_CHARS_MIN}
							max={TOPIC_CHARS_MAX}
							step={1}
							value={topicChars}
							onChange={onTopicCharsChange}
						/>
					</div>
					<div>
						<div className="flex items-center justify-between mb-2">
							<span className="text-[13px] text-text-dim tracking-[-0.13px]">
								Preview chars
							</span>
							<span className="text-[13px] text-text-dim font-mono">
								{chars}
							</span>
						</div>
						<Slider
							min={CHARS_MIN}
							max={CHARS_MAX}
							step={10}
							value={chars}
							onChange={onCharsChange}
						/>
					</div>
					<div>
						<div className="flex items-center justify-between mb-2">
							<span className="text-[13px] text-text-dim tracking-[-0.13px]">
								Chat input height
							</span>
							<span className="text-[13px] text-text-dim font-mono">
								{chatInputHeight} px
							</span>
						</div>
						<Slider
							min={CHAT_INPUT_HEIGHT_MIN}
							max={CHAT_INPUT_HEIGHT_MAX}
							step={4}
							value={chatInputHeight}
							onChange={onChatInputHeightChange}
						/>
					</div>
					<div>
						<div className="text-[13px] text-text-dim tracking-[-0.13px] mb-2">
							Indent
						</div>
						<SegmentedControl
							className="flex w-full"
							size="small"
							options={[
								{ value: 'auto', label: 'Auto' },
								{ value: 'flat', label: 'Flat' },
							]}
							value={indent}
							onValueChange={(v) => onIndentChange(v as IndentMode)}
						/>
					</div>
				</div>
			)}
		</Card>
	)
}

// ── Head gestures ─────────────────────────────────────────────────────────────

function HeadGesturesCard() {
	const { headGestures } = useAppCtx()
	const [expanded, setExpanded] = useState(false)
	const [up, setUp] = useState(() => headGestures.isLookUpEnabled())
	const [down, setDown] = useState(() => headGestures.isLookDownEnabled())
	const [calibrating, setCalibrating] = useState(false)
	// Only populated while a calibration is in flight; the raw IMU stream
	// is never shown to the user — the numbers were debug-only.
	const [calibrationPrompt, setCalibrationPrompt] = useState<string>('')

	const onUpChange = useCallback(
		async (next: boolean) => {
			setUp(next)
			await headGestures.setLookUpEnabled(next)
		},
		[headGestures],
	)
	const onDownChange = useCallback(
		async (next: boolean) => {
			setDown(next)
			await headGestures.setLookDownEnabled(next)
		},
		[headGestures],
	)

	const onCalibrate = useCallback(async () => {
		setCalibrating(true)
		setCalibrationPrompt('Get ready…')
		const wasUp = headGestures.isLookUpEnabled()
		const wasDown = headGestures.isLookDownEnabled()
		const wasActive = headGestures.isActive()
		if (!wasUp && !wasDown) await headGestures.setLookUpEnabled(true)
		await headGestures.setActive(true)
		headGestures.suspendDetection(true)

		const calibrator = new DirectionCalibrator({
			onStateChange: (s: CalibrationState) =>
				setCalibrationPrompt(describeCalibration(s)),
		})
		const unsubscribe = headGestures.subscribeSample((sample: ImuSample) => {
			calibrator.push(sample)
			const s = calibrator.getState()
			if (s.phase === 'done' && s.result) {
				headGestures.setDirection(s.result)
				setCalibrationPrompt('Calibration saved')
				cleanup(true)
			} else if (s.phase === 'failed') {
				setCalibrationPrompt('Calibration failed')
				cleanup(false)
			}
		})
		calibrator.start(performance.now())

		function cleanup(success: boolean) {
			unsubscribe()
			headGestures.suspendDetection(false)
			if (!wasUp) void headGestures.setLookUpEnabled(false)
			if (!wasDown) void headGestures.setLookDownEnabled(false)
			void headGestures.setActive(wasActive)
			// Briefly show the success/failure message, then go back to the
			// idle state so the card is just the button again.
			setTimeout(
				() => {
					setCalibrating(false)
					setCalibrationPrompt('')
				},
				success ? 1500 : 2500,
			)
		}
	}, [headGestures])

	return (
		<Card>
			<div className="flex items-center justify-between mb-2">
				<div className="flex items-center gap-1.5">
					<span className="text-default-title text-text">Head gestures</span>
					<InfoPopover title="Head gestures">
						<p>
							Tilt while reading to trigger actions. IMU only runs on the
							reading screen.
						</p>
						<p>
							<strong>Look up</strong> — voice Ask on the current note.
						</p>
						<p>
							<strong>Look down</strong> — open the QA Bank for this note.
						</p>
						<p>
							<strong>Calibrate</strong> — required once per session. Look
							straight, then down, then up; hold each a beat.
						</p>
						<p>
							If calibration fails, sit still and hold each pose a full
							second. Usually works on the second try.
						</p>
					</InfoPopover>
				</div>
				<button
					type="button"
					onClick={() => setExpanded((v) => !v)}
					aria-label={expanded ? 'Collapse' : 'Expand'}
					className="size-7 inline-flex items-center justify-center rounded-[6px] hover:bg-surface-light transition-colors"
				>
					<CollapseChevron open={expanded} />
				</button>
			</div>
			{expanded && (
				<>
					<div className="flex flex-col gap-1">
						<ListItem
							leading={
								<IcFeatHeadupAngle width={20} height={20} className="text-text-dim dark-invert" />
							}
							title="Look up to Ask"
							trailing={<Toggle checked={up} onChange={onUpChange} />}
						/>
						<ListItem
							leading={
								<IcFeatHeadupAngle
									width={20}
									height={20}
									className="text-text-dim dark-invert"
									style={{ transform: 'scaleY(-1)' }}
								/>
							}
							title="Look down for QA Bank"
							trailing={<Toggle checked={down} onChange={onDownChange} />}
						/>
					</div>
					<div className="flex items-center gap-3 mt-2">
						<YellowButton onClick={onCalibrate} disabled={calibrating}>
							<IcEditDisplayAdj width={16} height={16} />
							<span>{calibrating ? 'Calibrating…' : 'Calibrate'}</span>
						</YellowButton>
						{calibrating && calibrationPrompt && (
							<span className="text-[13px] text-text-dim tracking-[-0.13px] flex-1 leading-[36px]">
								{calibrationPrompt}
							</span>
						)}
					</div>
				</>
			)}
		</Card>
	)
}

function describeCalibration(s: CalibrationState): string {
	const pct = Math.round(s.holdProgress * 100)
	switch (s.phase) {
		case 'idle':
			return '—'
		case 'neutral':
			return `Look straight ahead · ${pct}%`
		case 'between-neutral-down':
			return `Get ready to look DOWN · ${pct}%`
		case 'down':
			return `Hold looking DOWN · ${pct}%`
		case 'between-down-up':
			return `Get ready to look UP · ${pct}%`
		case 'up':
			return `Hold looking UP · ${pct}%`
		case 'done':
			return 'calibration saved'
		case 'failed':
			return `failed: ${s.error ?? 'unknown'}`
	}
}

// ── Debug (was: Developer) ───────────────────────────────────────────────────
//
// Per the unified-home spec: header is "Debug [i]" with a concise
// info popup matching the Glasses Layout / Head Gestures pattern.
// Glasses status moves into the top of the body. Diagnostic buttons
// (srv / upd / list features / restart) live under the status row.
// Console log + Clear stay at the bottom. All button output prints
// to the same console area so the user has one place to read results.

function DeveloperCard({ bridgeReady }: { bridgeReady: boolean }) {
	const logRef = useRef<HTMLDivElement | null>(null)
	const clearRef = useRef<HTMLButtonElement | null>(null)
	const copyRef = useRef<HTMLButtonElement | null>(null)
	const installed = useRef(false)
	const [expanded, setExpanded] = useState(false)

	// installDebugConsole patches console.* to also write into a target
	// container. We keep the patch up the moment the user opens the
	// debug card so older entries flow into the log; if the card stays
	// collapsed forever no harm done — the patched console still works,
	// the log div is just hidden.
	useEffect(() => {
		if (expanded && !installed.current && logRef.current) {
			installDebugConsole(logRef.current, clearRef.current, copyRef.current)
			installed.current = true
		}
	}, [expanded])

	const onSync = useCallback(() => {
		console.info('[debug] manual sync triggered')
		void runReconcile()
	}, [])

	const onPeekLog = useCallback(async (kind: 'server' | 'updater') => {
		console.info(`[debug] peek ${kind}.log`)
		const result = await peekServerLog(kind)
		if (!result) {
			console.warn(`[${kind}-log] no server connected or request failed`)
			return
		}
		if (!result.line) {
			console.info(`[${kind}-log] (no log yet)`)
			return
		}
		console.info(`[${kind}-log] ${result.line}`)
	}, [])

	const onListFeatures = useCallback(async () => {
		console.info('[debug] listing /health.features')
		const features = await listServerFeatures()
		if (!features) {
			console.warn('[features] no server connected or request failed')
			return
		}
		console.info(`[features] ${JSON.stringify(features, null, 2)}`)
	}, [])

	const onRestart = useCallback(async () => {
		console.info('[debug] requesting server restart')
		const res = await restartServer()
		if (res.ok) {
			console.info('[restart] OK — server hot-restarting (brief WS disconnect)')
		} else {
			console.warn(`[restart] failed: ${res.reason ?? 'unknown'}`)
		}
	}, [])

	return (
		<Card>
			<div className="flex items-center justify-between mb-2">
				<div className="flex items-center gap-1.5">
					<span className="text-default-title text-text">Debug</span>
					<InfoPopover title="Debug">
						<p>Server pings. Output drops into the console below.</p>
						<p>
							<strong>srv</strong> · last line of server.log.
						</p>
						<p>
							<strong>upd</strong> · last line of updater.log.
						</p>
						<p>
							<strong>list</strong> · /health.features JSON.
						</p>
						<p>
							<strong>restart</strong> · hot-restart server. Brief WS
							disconnect; clients auto-reconnect.
						</p>
						<p>
							<strong>sync</strong> · force a notes reconcile.
						</p>
					</InfoPopover>
				</div>
				<button
					type="button"
					onClick={() => setExpanded((v) => !v)}
					aria-label={expanded ? 'Collapse' : 'Expand'}
					className="size-7 inline-flex items-center justify-center rounded-[6px] hover:bg-surface-light transition-colors"
				>
					<CollapseChevron open={expanded} />
				</button>
			</div>

			{expanded && (
				<>
					{/* Glasses status row — moved here from the header per the
					    unified-home spec. Status is purely informational; no
					    interactive affordance. */}
					<div className="flex items-center gap-2 mb-3">
						<IcStatusGlasses width={20} height={20} className="text-text-dim" />
						<span className="text-[13px] tracking-[-0.13px] text-text">
							Glasses:{' '}
							<span className={bridgeReady ? 'text-positive' : 'text-text-dim'}>
								{bridgeReady ? 'Connected' : 'Connecting…'}
							</span>
						</span>
					</div>

					{/* Diagnostic buttons. Each prints its result to the console
					    area below so the user has one place to read responses. */}
					<div className="flex flex-wrap items-center gap-1.5 mb-3">
						<DebugButton onClick={() => void onPeekLog('server')} title="Peek server log">srv</DebugButton>
						<DebugButton onClick={() => void onPeekLog('updater')} title="Peek updater log">upd</DebugButton>
						<DebugButton onClick={() => void onListFeatures()} title="List server features">list</DebugButton>
						<DebugButton onClick={() => void onRestart()} title="Hot-restart server">restart</DebugButton>
						<DebugButton onClick={onSync} title="Force notes sync">sync</DebugButton>
					</div>

					<Divider className="my-3" />

					<div className="flex items-center justify-between mb-2">
						<span className="text-[13px] text-text-dim tracking-[-0.13px]">
							Console
						</span>
						<div className="flex items-center gap-1.5">
							<button
								ref={copyRef}
								type="button"
								className="text-[12px] px-2 py-1 rounded-[6px] bg-surface-light text-text-dim hover:bg-surface-lighter"
								title="Copy console contents"
							>
								Copy
							</button>
							<button
								ref={clearRef}
								type="button"
								className="text-[12px] px-2 py-1 rounded-[6px] bg-surface-light text-text-dim hover:bg-surface-lighter"
							>
								Clear
							</button>
						</div>
					</div>
					<div
						ref={logRef}
						className="font-mono text-[11px] leading-snug max-h-56 overflow-y-auto rounded-[6px] bg-surface-light border border-border p-2"
						role="log"
						aria-live="polite"
					/>
				</>
			)}
		</Card>
	)
}

function DebugButton({
	onClick,
	title,
	children,
}: {
	onClick: () => void
	title: string
	children: React.ReactNode
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			aria-label={title}
			title={title}
			className="px-3 h-8 inline-flex items-center justify-center rounded-[6px] bg-surface-light text-text text-[11px] font-mono hover:bg-surface-lighter transition-colors"
		>
			{children}
		</button>
	)
}

// ── Top-level Settings view ──────────────────────────────────────────────────

export function SettingsView({ bridgeReady }: { bridgeReady: boolean }) {
	// Server first — sets up the free path (local LLM via --ollama). The
	// paid OpenRouter fallback follows so users discover the no-cost
	// option before reaching for their wallet. Bug report sits at the
	// bottom so it doesn't compete with primary controls but is always
	// reachable.
	return (
		<div className="flex flex-col gap-3 p-4">
			<NutshellServerCard />
			<OpenRouterCard />
			<ClaudeCodeCard />
			<VoiceToTextCard />
			<LayoutCard />
			<HeadGesturesCard />
			<DeveloperCard bridgeReady={bridgeReady} />
			<BugReportCard />
		</div>
	)
}
