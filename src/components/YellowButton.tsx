import { forwardRef, type ButtonHTMLAttributes } from 'react'

// Yellow primary action button — uses the toolkit's `--color-accent-warning`
// (#FEF991) instead of the default accent color. Reserved for the
// foreground actions on each card (Go, Save, Calibrate, Connect-when-valid)
// so they read clearly against the muted gray secondaries.
//
// Behaves like a normal <button>; auto-paired with Input.h-9 height by
// passing `size="sm"`-equivalent geometry inline.

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
	tone?: 'yellow' | 'auto'
}

export const YellowButton = forwardRef<HTMLButtonElement, Props>(
	({ tone = 'yellow', className = '', children, style, ...rest }, ref) => {
		const colorClass =
			tone === 'yellow'
				? 'bg-accent-warning hover:bg-accent-warning/90'
				: 'bg-surface-light text-text-dim hover:bg-surface-lighter'
		// Yellow background needs a fixed-dark foreground. The toolkit's
		// `text-text` swaps to white under [data-theme="dark"], which kills
		// contrast against the yellow. Force a dark hex regardless of theme.
		const yellowTextStyle =
			tone === 'yellow' ? { color: '#1a1a1a', ...style } : style
		return (
			<button
				ref={ref}
				type="button"
				{...rest}
				style={yellowTextStyle}
				className={`inline-flex items-center justify-center gap-2 h-9 px-4 rounded-[6px] text-[15px] tracking-[-0.15px] transition-colors cursor-pointer disabled:opacity-50 disabled:pointer-events-none ${colorClass} ${className}`}
			>
				{children}
			</button>
		)
	},
)
YellowButton.displayName = 'YellowButton'
