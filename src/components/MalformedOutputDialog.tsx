import { useEffect, type ReactNode } from 'react'
import { IcEditCross } from 'even-toolkit/web/icons/svg-icons'

// Debug-style popup for the "Malformed output" error: full error message
// at the top in bold, and the raw model output below in a scrollable
// monospace block. Used so the developer can see what the LLM actually
// emitted when schema validation fails.
//
// Styled with red borders + red text to match the inline error chip the
// magnifier was launched from. Self-contained portal-style overlay (no
// toolkit Dialog) because we need a top-right X and a scrollable body
// region — the toolkit's Dialog doesn't expose either.

interface Props {
	message: string
	output?: string
	onClose: () => void
}

export function MalformedOutputDialog({ message, output, onClose }: Props) {
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') onClose()
		}
		window.addEventListener('keydown', onKey)
		return () => window.removeEventListener('keydown', onKey)
	}, [onClose])

	return (
		<div
			className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-overlay"
			onClick={onClose}
		>
			<div
				className="w-full max-w-md max-h-[85vh] flex flex-col rounded-[10px] bg-surface border-2 border-negative shadow-xl"
				onClick={(e) => e.stopPropagation()}
			>
				<div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-negative/40">
					<h3 className="text-default-title text-negative pr-2">
						{message}
					</h3>
					<button
						type="button"
						onClick={onClose}
						aria-label="Close"
						className="size-7 inline-flex shrink-0 items-center justify-center rounded-[6px] text-negative hover:bg-negative-alpha transition-colors"
					>
						<IcEditCross width={14} height={14} />
					</button>
				</div>
				<div className="flex-1 min-h-0 overflow-auto px-5 py-3">
					<OutputBlock output={output} />
				</div>
			</div>
		</div>
	)
}

function OutputBlock({ output }: { output?: string }): ReactNode {
	if (!output) {
		return (
			<p className="text-[13px] text-text-dim italic">
				No raw output captured for this error.
			</p>
		)
	}
	return (
		<pre className="text-[12px] tracking-[-0.12px] text-negative whitespace-pre-wrap break-words font-mono leading-relaxed">
			{output}
		</pre>
	)
}
