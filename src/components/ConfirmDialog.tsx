import type { ReactNode } from 'react'
import { Dialog } from 'even-toolkit/web'

// Custom-modal replacement for the native `window.confirm()`. Drop-in
// for any "are you sure?" flow — keeps the look consistent with the
// rest of the app's modals (SyncDiscardFlow, ModelPickerDialog,
// InfoPopover, BugReportCard) instead of falling back to the iOS /
// Chrome system popup.
//
// Imperative confirm (await for a boolean) was tempting but would need
// portal management and a global host component; the controlled-prop
// shape below is simpler and matches every other Dialog in the app.

interface Props {
	open: boolean
	title: string
	/** Optional body — string or rich content. Wrapped in a styled
	 *  paragraph that matches InfoPopover's body treatment. */
	message?: ReactNode
	/** Defaults to "Cancel" / "Confirm". */
	cancelLabel?: string
	confirmLabel?: string
	/** Use 'danger' for destructive actions (red confirm button). */
	variant?: 'default' | 'danger'
	onCancel: () => void
	onConfirm: () => void
}

export function ConfirmDialog({
	open,
	title,
	message,
	cancelLabel = 'Cancel',
	confirmLabel = 'Confirm',
	variant = 'default',
	onCancel,
	onConfirm,
}: Props) {
	return (
		<Dialog
			open={open}
			onClose={onCancel}
			title={title}
			actions={[
				{ label: cancelLabel, onClick: onCancel },
				{
					label: confirmLabel,
					onClick: onConfirm,
					variant: variant === 'danger' ? 'danger' : undefined,
				},
			]}
		>
			{message != null && (
				<div className="text-[14px] tracking-[-0.14px] text-text leading-relaxed flex flex-col gap-2 mt-1 max-h-[55vh] overflow-y-auto pr-1">
					{typeof message === 'string' ? <p>{message}</p> : message}
				</div>
			)}
		</Dialog>
	)
}
