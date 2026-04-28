import { Loading } from 'even-toolkit/web'
import { IcStatusCheckmark } from 'even-toolkit/web/icons/svg-icons'
import { useServerUpdating } from '../state/server-updating'

// Slim strip at the top of App that surfaces "server is restarting" to
// the user even when (a) the big overlay was dismissed or (b) the
// webview was reopened mid-update. Cannot be dismissed; only goes away
// when the singleton transitions to idle (success-fade or stale
// timeout).
//
// Same toolkit Loading spinner as the overlay — visual continuity with
// the bigger surface.

export function ServerUpdatingBanner() {
	const state = useServerUpdating()
	if (state.kind === 'idle') return null

	const isSuccess = state.kind === 'success'
	const label = isSuccess
		? `Update Successful! v${state.toVersion}`
		: 'Server Updating…'

	return (
		<div
			className={`flex items-center justify-center gap-2 px-3 py-2 border-b border-border transition-colors ${isSuccess ? 'bg-positive-alpha' : 'bg-surface-light'}`}
		>
			{isSuccess ? (
				<IcStatusCheckmark
					width={14}
					height={14}
					className="text-positive shrink-0"
				/>
			) : (
				<Loading size={14} />
			)}
			<span
				className={`text-[13px] tracking-[-0.13px] truncate ${isSuccess ? 'text-text' : 'text-text-dim'}`}
			>
				{label}
			</span>
		</div>
	)
}
