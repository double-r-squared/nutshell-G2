import { useEffect, useState } from 'react'

// Simple sun/moon toggle. Persists the choice to localStorage and applies
// it to <html> via the [data-theme] attribute, which the theme.css
// override blocks key off. "System" mode (the default) falls back to the
// OS prefers-color-scheme media query.
//
// Three states cycle: system → light → dark → system. Icon shows what's
// currently effective (sun if light is in effect, moon if dark).

type Pref = 'system' | 'light' | 'dark'

const STORAGE_KEY = 'nutshell:theme-pref'

// First-run default is Light mode. Users with no saved preference get
// the bright UI on their first launch; if they prefer System or Dark
// they tap the toggle to cycle to it (the choice persists from then on).
function readPref(): Pref {
	const v = localStorage.getItem(STORAGE_KEY)
	if (v === 'light' || v === 'dark' || v === 'system') return v
	return 'light'
}

function applyPref(p: Pref) {
	if (p === 'system') document.documentElement.removeAttribute('data-theme')
	else document.documentElement.setAttribute('data-theme', p)
	localStorage.setItem(STORAGE_KEY, p)
}

function effectiveIsDark(p: Pref): boolean {
	if (p === 'dark') return true
	if (p === 'light') return false
	return window.matchMedia('(prefers-color-scheme: dark)').matches
}

function nextPref(p: Pref): Pref {
	if (p === 'system') return 'light'
	if (p === 'light') return 'dark'
	return 'system'
}

export function ThemeToggle({ className }: { className?: string }) {
	const [pref, setPref] = useState<Pref>(() => readPref())
	const [isDark, setIsDark] = useState(() => effectiveIsDark(readPref()))

	useEffect(() => {
		applyPref(pref)
		setIsDark(effectiveIsDark(pref))
	}, [pref])

	useEffect(() => {
		// When in System mode, the effective theme follows the OS — listen
		// for changes so the icon flips without a page reload.
		const mq = window.matchMedia('(prefers-color-scheme: dark)')
		const handler = () => {
			if (readPref() === 'system') setIsDark(mq.matches)
		}
		mq.addEventListener('change', handler)
		return () => mq.removeEventListener('change', handler)
	}, [])

	const label =
		pref === 'system'
			? `Theme: System (${isDark ? 'Dark' : 'Light'})`
			: `Theme: ${pref === 'dark' ? 'Dark' : 'Light'}`

	return (
		<button
			type="button"
			onClick={() => setPref(nextPref(pref))}
			aria-label={label}
			title={label}
			className={`size-9 inline-flex items-center justify-center rounded-[6px] hover:bg-surface-light transition-colors ${className ?? ''}`}
		>
			{isDark ? <MoonIcon /> : <SunIcon />}
		</button>
	)
}

function SunIcon() {
	return (
		<svg
			width="20"
			height="20"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.8"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<circle cx="12" cy="12" r="4.2" />
			<path d="M12 2v2M12 20v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M2 12h2M20 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" />
		</svg>
	)
}

function MoonIcon() {
	return (
		<svg
			width="20"
			height="20"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.8"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5 8.5 8.5 0 1 0 20.5 14.5Z" />
		</svg>
	)
}
