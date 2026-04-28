import { useEffect, useMemo, useRef, useState } from 'react'
import { Loading } from 'even-toolkit/web'
import {
	IcEditCross,
	IcStatusCheckmark,
} from 'even-toolkit/web/icons/svg-icons'
import { MalformedOutputDialog } from './MalformedOutputDialog'

// Reserved-space status slot that sits between the URL/file inputs and
// the notes feed. Always rendered (so it doesn't shift the page on
// transitions); only its content changes.
//
// States:
//   - idle    — empty placeholder; collapses to zero visible chrome but
//               keeps the same vertical footprint as a small Card.
//   - loading — pixel-art Loading spinner + typewriter hero verb. Fixed
//               width-content alignment (centered).
//   - success — green check + the resolved title or URL. Fades out
//               after a short hold so the user gets to read it.
//   - error   — red message with a dismiss `X`.

// `source` distinguishes work happening on this device (default: 'phone')
// from work that an adjacent client (browser extension) is doing and has
// pushed via the cross-client `ingest-progress` WS event. The loading
// hero prepends `extension:` when source !== 'phone' so the user can
// tell which client is rummaging without notes magically appearing.
export type IngestSource = 'phone' | 'extension'

export type IngestErrorTarget = 'openrouter' | 'server'

export type IngestStatus =
	| { kind: 'idle' }
	| { kind: 'loading'; source?: IngestSource; label?: string }
	| { kind: 'success'; title: string; source?: IngestSource }
	| {
		// Note created, but via the Jina fallback because the LLM failed.
		// User still gets a usable note; this slot communicates that the
		// LLM step was skipped and exposes the underlying error via the
		// same magnifier popup pattern.
		kind: 'warning'
		title: string
		message: string
		detail?: { message: string; output?: string }
		source?: IngestSource
	}
	| {
		kind: 'error'
		message: string
		// When set, the error row gets a magnifying-glass affordance that
		// opens a popup with the full message + raw output. Used for
		// malformed-LLM-output debugging.
		detail?: { message: string; output?: string }
		source?: IngestSource
		// Which Settings error log this error was pushed to. Drives the
		// "see settings for more detail" link's navigation target.
		// Defaults to 'openrouter' when not provided so legacy call sites
		// stay correct.
		target?: IngestErrorTarget
	}

// Mix of straightforward and intentionally goofy hero verbs that cycle
// while we wait. Keep them short — long phrases feel slow at typewriter
// speed.
const HERO_VERBS = [
	'searching…',
	'looking…',
	'loading…',
	'fetching…',
	'reading…',
	'scanning…',
	'thinking…',
	'browsing…',
	'parsing…',
	'consulting the oracle…',
	'asking the librarian…',
	'summoning…',
	'rummaging…',
	'untangling…',
	'pondering…',
	'computing the vibes…',
]

interface Props {
	status: IngestStatus
	onDismissError: () => void
	onSuccessFaded?: () => void
}

export function IngestStatus({ status, onDismissError, onSuccessFaded }: Props) {
	const [fading, setFading] = useState(false)
	const [detailOpen, setDetailOpen] = useState(false)
	const fadeTimer = useRef<number | null>(null)

	useEffect(() => {
		if (status.kind === 'success') {
			setFading(false)
			// hold briefly, then fade
			window.clearTimeout(fadeTimer.current ?? undefined)
			fadeTimer.current = window.setTimeout(() => setFading(true), 1800)
			const handoff = window.setTimeout(() => onSuccessFaded?.(), 2600)
			return () => {
				window.clearTimeout(fadeTimer.current ?? undefined)
				window.clearTimeout(handoff)
			}
		}
		setFading(false)
		return undefined
	}, [status, onSuccessFaded])

	return (
		<div className="min-h-[44px]">
			{status.kind === 'idle' && (
				<div className="h-[44px]" aria-hidden />
			)}
			{status.kind === 'loading' && <LoadingHero source={status.source} />}
			{status.kind === 'success' && (
				<div
					className={`h-[44px] flex items-center justify-center gap-2 px-4 rounded-[6px] bg-surface text-text transition-opacity duration-700 ${fading ? 'opacity-0' : 'opacity-100'}`}
				>
					<IcStatusCheckmark width={18} height={18} className="text-positive" />
					<span className="text-[14px] tracking-[-0.14px] truncate">
						{status.title}
					</span>
				</div>
			)}
			{status.kind === 'warning' && (
				<>
					<div
						className="h-[44px] flex items-center justify-between gap-2 px-3 rounded-[6px] bg-surface border"
						style={{ borderColor: '#fef991', color: '#1a1a1a' }}
					>
						<div className="flex items-center gap-2 min-w-0 flex-1">
							<span
								className="size-2.5 rounded-full shrink-0"
								style={{ background: '#fef991' }}
								aria-hidden
							/>
							<span className="text-[13px] tracking-[-0.13px] text-text truncate">
								<span className="font-medium">{status.title}</span>
								<span className="text-text-dim"> · {status.message}</span>
							</span>
						</div>
						{status.detail && (
							<button
								type="button"
								onClick={() => setDetailOpen(true)}
								aria-label="Show details"
								title="Show details"
								className="size-7 inline-flex shrink-0 items-center justify-center rounded-[6px] text-text-dim hover:text-text hover:bg-surface-light"
							>
								<MagnifierIcon />
							</button>
						)}
						<button
							type="button"
							onClick={onDismissError}
							aria-label="Dismiss"
							className="size-7 inline-flex shrink-0 items-center justify-center rounded-[6px] text-text-dim hover:text-text hover:bg-surface-light"
						>
							<IcEditCross width={14} height={14} />
						</button>
					</div>
					{status.detail && detailOpen && (
						<MalformedOutputDialog
							message={status.detail.message}
							output={status.detail.output}
							onClose={() => setDetailOpen(false)}
						/>
					)}
				</>
			)}
			{status.kind === 'error' && (
				<>
					<div className="h-[44px] flex items-center justify-between gap-2 px-3 rounded-[6px] bg-surface border border-negative/40">
						<span className="text-[13px] text-negative tracking-[-0.13px] truncate flex-1">
							{status.message}
						</span>
						{status.detail && (
							<button
								type="button"
								onClick={() => setDetailOpen(true)}
								aria-label="Show details"
								title="Show details"
								className="size-7 inline-flex shrink-0 items-center justify-center rounded-[6px] text-negative hover:bg-negative-alpha"
							>
								<MagnifierIcon />
							</button>
						)}
						<button
							type="button"
							onClick={onDismissError}
							aria-label="Dismiss"
							className="size-7 inline-flex shrink-0 items-center justify-center rounded-[6px] text-negative hover:bg-negative-alpha"
						>
							<IcEditCross width={14} height={14} />
						</button>
					</div>
					{status.detail && detailOpen && (
						<MalformedOutputDialog
							message={status.detail.message}
							output={status.detail.output}
							onClose={() => setDetailOpen(false)}
						/>
					)}
				</>
			)}
		</div>
	)
}

function LoadingHero({ source }: { source?: IngestSource }) {
	const verb = useCyclingVerb(HERO_VERBS, 2400)
	const typed = useTypewriter(verb, 50)
	const prefix = source && source !== 'phone' ? `${source}: ` : ''
	return (
		<div className="h-[44px] flex items-center justify-center gap-3 px-4 rounded-[6px] bg-surface text-text">
			<Loading size={18} />
			<span className="text-[14px] tracking-[-0.14px] font-mono text-text-dim min-w-[10ch]">
				{prefix}
				{typed}
				<span className="ml-0.5 inline-block w-[1ch] animate-blink">|</span>
			</span>
		</div>
	)
}

// One-time random seed so each session feels different without flickering.
function useCyclingVerb(verbs: string[], cycleMs = 2000): string {
	// Shuffle once on mount, then cycle deterministically.
	const ordered = useMemo(() => shuffled(verbs), [verbs])
	const [index, setIndex] = useState(0)
	useEffect(() => {
		const t = window.setInterval(
			() => setIndex((i) => (i + 1) % ordered.length),
			cycleMs,
		)
		return () => window.clearInterval(t)
	}, [ordered, cycleMs])
	return ordered[index]
}

function MagnifierIcon() {
	return (
		<svg
			width="16"
			height="16"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.8"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<circle cx="11" cy="11" r="6.5" />
			<path d="m20 20-3.5-3.5" />
		</svg>
	)
}

function shuffled<T>(arr: T[]): T[] {
	const out = [...arr]
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1))
		;[out[i], out[j]] = [out[j], out[i]]
	}
	return out
}

function useTypewriter(text: string, speed = 60): string {
	const [shown, setShown] = useState('')
	useEffect(() => {
		setShown('')
		let i = 0
		const t = window.setInterval(() => {
			i += 1
			setShown(text.slice(0, i))
			if (i >= text.length) window.clearInterval(t)
		}, speed)
		return () => window.clearInterval(t)
	}, [text, speed])
	return shown
}
