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
				{/* Slightly larger body text than the card subtitles so popups
				    feel like reading material; tighter gap between a heading
				    paragraph (with <strong>) and its description, wider gap
				    between sections. */}
				<div className="text-[15px] tracking-[-0.15px] text-text leading-relaxed flex flex-col gap-3 mt-2 [&_p:has(strong:only-child)]:mb-[-6px] [&_strong]:text-text-highlight">
					{children}
				</div>
			</Dialog>
		</>
	)
}
