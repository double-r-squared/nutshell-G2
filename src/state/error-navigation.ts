import { useSyncExternalStore } from 'react'

// Cross-component coordination for the "see settings for more detail"
// link in the loading popup. The link tap needs to:
//
//   1. Switch the view to Settings.
//   2. Ensure the relevant card (OpenRouter or Server) is expanded.
//   3. Auto-expand the most recent error row in that card's Recent
//      errors log.
//   4. Trigger a one-shot red border pulse on the row so the user's
//      eye lands on it.
//
// We can't pass a callback chain through the component tree because the
// popup is rendered above the views and the cards live deep in
// SettingsView. Singleton state is the cleanest fit — the popup writes
// a `request`, the App reads it to switch view, the relevant card reads
// it to expand + pulse.
//
// Cleared by the consumer that reacts to it (the card consumes-and-
// clears) so subsequent navigations work the same way.

export type ErrorLogTarget = 'openrouter' | 'server'

export interface NavigationRequest {
	id: string
	target: ErrorLogTarget
	at: number
}

let current: NavigationRequest | null = null
const listeners = new Set<() => void>()

function notify() {
	for (const l of listeners) l()
}

export function getNavigationRequest(): NavigationRequest | null {
	return current
}

export function requestErrorNavigation(target: ErrorLogTarget): void {
	current = {
		id: `nav-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
		target,
		at: Date.now(),
	}
	notify()
}

export function consumeNavigationRequest(): NavigationRequest | null {
	const taken = current
	current = null
	notify()
	return taken
}

export function useNavigationRequest(): NavigationRequest | null {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l)
			return () => listeners.delete(l)
		},
		getNavigationRequest,
	)
}
