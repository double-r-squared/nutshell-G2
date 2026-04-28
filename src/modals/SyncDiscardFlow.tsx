import { useState } from 'react'
import { Dialog, Input } from 'even-toolkit/web'

// Two-step modal flow that fires when a server-side reconcile finds notes
// the phone doesn't have.
//
// Step 1: choose Sync (download) or Discard (wipe).
// Step 2 (Discard only): type-to-confirm gate — Delete is a no-op until
// the input matches "yes delete" exactly.

export interface ServerOnlyItem {
	id: string
	title: string
}

export interface SyncDiscardFlowProps {
	open: boolean
	serverOnly: ServerOnlyItem[]
	onClose: () => void
	onSync: (items: ServerOnlyItem[]) => void | Promise<void>
	onDiscard: (items: ServerOnlyItem[]) => void | Promise<void>
}

export function SyncDiscardFlow({
	open,
	serverOnly,
	onClose,
	onSync,
	onDiscard,
}: SyncDiscardFlowProps) {
	const [step, setStep] = useState<'choose' | 'confirm'>('choose')
	const [confirmText, setConfirmText] = useState('')
	const n = serverOnly.length

	if (!open) return null

	const reset = () => {
		setStep('choose')
		setConfirmText('')
	}

	if (step === 'choose') {
		return (
			<Dialog
				open
				onClose={() => {
					reset()
					onClose()
				}}
				title={`${n} note${n !== 1 ? 's' : ''} on the server aren't on this phone.`}
				actions={[
					{
						label: 'Sync',
						onClick: () => {
							void onSync(serverOnly)
							reset()
							onClose()
						},
					},
					{
						label: 'Discard',
						variant: 'danger',
						onClick: () => setStep('confirm'),
					},
				]}
			/>
		)
	}

	return (
		<Dialog
			open
			onClose={() => {
				reset()
				onClose()
			}}
			title="Are you sure?"
			actions={[
				{
					label: 'Cancel',
					onClick: () => setStep('choose'),
				},
				{
					label: 'Delete',
					variant: 'danger',
					onClick: () => {
						if (confirmText !== 'yes delete') return
						void onDiscard(serverOnly)
						reset()
						onClose()
					},
				},
			]}
		>
			<div className="mt-2 flex flex-col gap-2">
				<p className="text-sm" style={{ color: 'var(--color-text-dim)' }}>
					Type <code>yes delete</code> to permanently delete {n} note
					{n !== 1 ? 's' : ''} from the server.
				</p>
				<Input
					value={confirmText}
					onChange={(e) => setConfirmText(e.target.value)}
					placeholder="yes delete"
					autoComplete="off"
					autoFocus
				/>
			</div>
		</Dialog>
	)
}
