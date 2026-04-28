import { Loading } from 'even-toolkit/web'
import { IcStatusCheckmark } from 'even-toolkit/web/icons/svg-icons'
import {
	dismissBigOverlay,
	useServerUpdating,
} from '../state/server-updating'

// Big modal that fires on user-initiated server updates. The auto-
// detect path always sets bigOverlayDismissed = true, so this only
// shows during a manual /admin/update flow (which we'll wire when
// that endpoint lands). Building the component now so Bucket-2
// follow-up is a single-file glue change rather than a rewrite.
//
// Visual: opaque-center radial gradient on a translucent backdrop.
// Spinner stacked above the status text. Tapping outside the spinner
// area dismisses to the small banner; tapping the spinner area is a
// no-op (drag-padding to prevent fat-finger dismisses).

export function ServerUpdatingOverlay() {
	const state = useServerUpdating()
	if (state.kind === 'idle') return null
	if (state.kind === 'updating' && state.bigOverlayDismissed) return null

	const isSuccess = state.kind === 'success'
	const label = isSuccess
		? `Update Successful! v${(state as { toVersion: string }).toVersion}`
		: 'Updating Server …'

	return (
		<div
			className={`fixed inset-0 z-50 flex items-center justify-center transition-opacity duration-700 ${isSuccess ? 'opacity-90' : 'opacity-100'}`}
			onClick={() => {
				if (!isSuccess) dismissBigOverlay()
			}}
			style={{
				// Radial gradient: opaque center, transparent edges. The opaque
				// color follows the theme background so light/dark both look
				// right; the outer fades to fully-transparent so the page is
				// still vaguely visible.
				background:
					'radial-gradient(circle at center, var(--color-bg) 0%, var(--color-bg) 30%, rgba(0,0,0,0) 80%)',
			}}
		>
			<div
				className="flex flex-col items-center gap-4 p-8"
				onClick={(e) => e.stopPropagation()}
			>
				{isSuccess ? (
					<IcStatusCheckmark
						width={48}
						height={48}
						className="text-positive"
					/>
				) : (
					<Loading size={48} />
				)}
				<span className="text-default-title text-text text-center max-w-[280px]">
					{label}
				</span>
				{!isSuccess && (
					<span className="text-[12px] text-text-dim text-center">
						Tap outside to dismiss; update continues in background.
					</span>
				)}
			</div>
		</div>
	)
}
