import { useState, type ReactNode } from 'react'
import { Dialog } from 'even-toolkit/web'
import { IcStatusInfo } from 'even-toolkit/web/icons/svg-icons'

// Compact info-affordance: a small `i` button paired with a card title.
// On tap opens a Dialog explaining what the card's settings do, so each
// card stays clean and dense without inline subtitle clutter.

interface Props {
	title: string
	children: ReactNode
	className?: string
	ariaLabel?: string
}

export function InfoPopover({ title, children, className = '', ariaLabel }: Props) {
	const [open, setOpen] = useState(false)
	return (
		<>
			<button
				type="button"
				onClick={() => setOpen(true)}
				aria-label={ariaLabel ?? `About ${title}`}
				title={ariaLabel ?? `About ${title}`}
				className={`size-7 inline-flex shrink-0 items-center justify-center rounded-full text-text-dim hover:text-text hover:bg-surface-light transition-colors ${className}`}
			>
				<IcStatusInfo width={16} height={16} />
			</button>
			<Dialog
				open={open}
				onClose={() => setOpen(false)}
				title={title}
				actions={[{ label: 'Got it', onClick: () => setOpen(false) }]}
			>
				{/* Plain bold + body text — no special font tricks (broke in
				    dark mode), no negative-margin hacks. Fixed max height
				    with overflow-y-auto so longer info blocks scroll inside
				    the dialog instead of stretching it down the page. */}
				<div className="text-[14px] tracking-[-0.14px] text-text leading-relaxed flex flex-col gap-2 mt-1 max-h-[55vh] overflow-y-auto pr-1">
					{children}
				</div>
			</Dialog>
		</>
	)
}
