import { useEffect, useMemo, useState } from 'react'
import { Loading } from 'even-toolkit/web'
import {
	IcEditCross,
	IcStatusAlert,
	IcStatusCheckmark,
	IcGuideSearch,
} from 'even-toolkit/web/icons/svg-icons'
import { useIngestStatus, setIngestStatus } from '../state/ingest-status'
import { requestErrorNavigation } from '../state/error-navigation'
import { MalformedOutputDialog } from './MalformedOutputDialog'

// Full-screen modal that replaces the old inline IngestStatus slot.
// Drives off the same `IngestStatus` singleton — the popup is just a
// different presentation of the same state machine.
//
//   loading: large pixel-art Loading sprite + typewriter hero text,
//            both centered, separate rows so the typewriter can shift
//            character-by-character without nudging the sprite.
//            Undismissable — block all interaction so the user can't
//            queue a second upload while the first is in flight.
//
//   success: large checkmark replaces the sprite, message is "<title>
//            saved to notes!", popup auto-fades after a short hold.
//
//   error:   red alert icon replaces the sprite, shortened error replaces
//            the typewriter, "see settings for more detail" link
//            (search-icon prefix) underneath. Dismissable. The card
//            border pulses once on entry so the eye lands there.
//
// "Extension" top bar appears when `source !== 'phone'` to identify
// calls that came in via the extension's WS relay. Bar is fixed
// light-cream (#FEF991, the toolkit's accent-warning color) with black
// text regardless of theme — same color discipline as the YellowButton.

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

const SUCCESS_HOLD_MS = 1100
const SUCCESS_FADE_MS = 600

export function LoadingPopup() {
	const status = useIngestStatus()
	const [fading, setFading] = useState(false)
	const [detailOpen, setDetailOpen] = useState(false)

	useEffect(() => {
		if (status.kind !== 'success') {
			setFading(false)
			return
		}
		setFading(false)
		const fadeAt = window.setTimeout(() => setFading(true), SUCCESS_HOLD_MS)
		const handoff = window.setTimeout(
			() => setIngestStatus({ kind: 'idle' }),
			SUCCESS_HOLD_MS + SUCCESS_FADE_MS,
		)
		return () => {
			window.clearTimeout(fadeAt)
			window.clearTimeout(handoff)
		}
	}, [status])

	const visible =
		status.kind === 'loading' || status.kind === 'success' || status.kind === 'error' || status.kind === 'warning'

	if (!visible) return null

	const showExtensionBar =
		(status.kind === 'loading' || status.kind === 'success' || status.kind === 'error' || status.kind === 'warning') &&
		status.source &&
		status.source !== 'phone'

	const dismissable = status.kind === 'error' || status.kind === 'warning'
	const barLabel = trimLabel(deriveLabel(status))

	const onBackdropClick = () => {
		if (dismissable) setIngestStatus({ kind: 'idle' })
	}

	const onSeeSettings = () => {
		if (status.kind !== 'error') return
		const target = status.target ?? 'openrouter'
		requestErrorNavigation(target)
		setIngestStatus({ kind: 'idle' })
	}

	return (
		<div
			role="dialog"
			aria-modal="true"
			className={`fixed inset-0 z-50 flex items-center justify-center p-6 bg-overlay transition-opacity duration-${SUCCESS_FADE_MS} ${fading ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
			onClick={onBackdropClick}
		>
			<div
				onClick={(e) => e.stopPropagation()}
				className="relative w-full max-w-[320px] rounded-[12px] bg-surface shadow-xl overflow-hidden"
			>
				{showExtensionBar && (
					<div
						className="flex items-center justify-between gap-2 px-4 py-2 text-[12px] font-medium tracking-[-0.12px]"
						style={{ background: '#FEF991', color: '#1a1a1a' }}
					>
						<span className="truncate">
							extension{barLabel ? ` - ${barLabel}` : ''}
						</span>
						{dismissable && (
							<button
								type="button"
								onClick={() => setIngestStatus({ kind: 'idle' })}
								aria-label="Dismiss"
								className="size-5 inline-flex shrink-0 items-center justify-center rounded-[4px] hover:bg-black/10 transition-colors"
								style={{ color: '#1a1a1a' }}
							>
								<IcEditCross width={12} height={12} />
							</button>
						)}
					</div>
				)}

				<div className="flex flex-col items-center gap-4 px-6 py-8">
					{status.kind === 'loading' && <LoadingBody />}
					{status.kind === 'success' && <SuccessBody title={status.title} />}
					{status.kind === 'warning' && (
						<ErrorBody
							message={`${status.title} · ${status.message}`}
							onSeeSettings={onSeeSettings}
							onDismiss={() => setIngestStatus({ kind: 'idle' })}
							onShowDetail={status.detail ? () => setDetailOpen(true) : undefined}
							tone="warning"
							showDismiss={!showExtensionBar}
						/>
					)}
					{status.kind === 'error' && (
						<ErrorBody
							message={status.message}
							onSeeSettings={onSeeSettings}
							onDismiss={() => setIngestStatus({ kind: 'idle' })}
							onShowDetail={status.detail ? () => setDetailOpen(true) : undefined}
							tone="error"
							showDismiss={!showExtensionBar}
						/>
					)}
				</div>
			</div>

			{(status.kind === 'error' || status.kind === 'warning') && status.detail && detailOpen && (
				<MalformedOutputDialog
					message={status.detail.message}
					output={status.detail.output}
					onClose={() => setDetailOpen(false)}
				/>
			)}
		</div>
	)
}

function deriveLabel(status: ReturnType<typeof useIngestStatus>): string {
	switch (status.kind) {
		case 'loading':
			return status.label ?? ''
		case 'success':
			return status.title
		case 'warning':
			return status.title
		case 'error':
			return status.message
		default:
			return ''
	}
}

function trimLabel(label: string, max = 30): string {
	const cleaned = label.trim()
	if (cleaned.length <= max) return cleaned
	return `${cleaned.slice(0, max - 1)}…`
}

function LoadingBody() {
	const verb = useCyclingVerb(HERO_VERBS, 2400)
	const typed = useTypewriter(verb, 50)
	return (
		<>
			<Loading size={64} className="text-accent" />
			<div className="text-[15px] tracking-[-0.15px] font-mono text-text-dim min-w-[12ch] text-center">
				{typed}
				<span className="ml-0.5 inline-block w-[1ch] animate-blink">|</span>
			</div>
		</>
	)
}

function SuccessBody({ title }: { title: string }) {
	return (
		<>
			<IcStatusCheckmark width={56} height={56} className="text-positive" />
			<div className="text-[15px] tracking-[-0.15px] text-text text-center break-words">
				<span className="font-medium">{title}</span> saved to notes!
			</div>
		</>
	)
}

function ErrorBody({
	message,
	onSeeSettings,
	onDismiss,
	onShowDetail,
	tone,
	showDismiss,
}: {
	message: string
	onSeeSettings: () => void
	onDismiss: () => void
	onShowDetail?: () => void
	tone: 'error' | 'warning'
	showDismiss: boolean
}) {
	const iconClass = tone === 'warning' ? 'text-accent-warning' : 'text-negative'
	const textClass = tone === 'warning' ? 'text-text' : 'text-negative'
	return (
		<>
			<IcStatusAlert width={56} height={56} className={iconClass} />
			<button
				type="button"
				onClick={onSeeSettings}
				className={`inline-flex items-start gap-2 text-[15px] tracking-[-0.15px] text-center break-words hover:opacity-80 transition-opacity ${textClass}`}
				aria-label="Open settings to see error detail"
			>
				<span>{message}</span>
				<IcGuideSearch width={14} height={14} className="shrink-0 mt-1 opacity-70" />
			</button>
			{onShowDetail && (
				<button
					type="button"
					onClick={onShowDetail}
					className="text-[12px] tracking-[-0.12px] text-text-dim hover:text-text transition-colors underline"
				>
					show raw output
				</button>
			)}
			{showDismiss && (
				<button
					type="button"
					onClick={onDismiss}
					aria-label="Dismiss"
					className="absolute top-2 right-2 size-7 inline-flex items-center justify-center rounded-[6px] text-text-dim hover:text-text hover:bg-surface-light transition-colors"
				>
					<IcEditCross width={14} height={14} />
				</button>
			)}
		</>
	)
}

function useCyclingVerb(verbs: string[], cycleMs = 2000): string {
	const ordered = useMemo(() => shuffled(verbs), [verbs])
	const [index, setIndex] = useState(0)
	useEffect(() => {
		const t = window.setInterval(() => setIndex((i) => (i + 1) % ordered.length), cycleMs)
		return () => window.clearInterval(t)
	}, [ordered, cycleMs])
	return ordered[index]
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
