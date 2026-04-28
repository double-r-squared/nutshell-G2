import { useSyncExternalStore } from 'react'
import type { AppState } from '../UI/controller'

// React-friendly façade over the imperative AppState the GlassesApp drives.
//
// The phone webview's React tree needs to re-render when the glasses state
// changes (current screen, current item, section, last call, items list).
// AppState already exposes `onChange` — we wrap it with a subscribe API so
// components can use `useSyncExternalStore`.
//
// A second small counter is exposed for changes that aren't in AppState
// (saved doc-server entry, server-LLM toggles, head-gesture status). Any
// such mutation calls `bump()` and dependent components re-render.

export interface AppStore {
	state: AppState
	subscribe: (l: () => void) => () => void
	getSnapshot: () => AppState
	bump: () => void
	subscribeBump: (l: () => void) => () => void
	getBump: () => number
}

export function createAppStore(state: AppState): AppStore {
	const stateListeners = new Set<() => void>()
	const bumpListeners = new Set<() => void>()
	let bumpVersion = 0

	const bump = () => {
		bumpVersion += 1
		for (const l of bumpListeners) l()
	}

	const previousOnChange = state.onChange
	// Patched onChange also bumps the version counter. `useSyncExternalStore`
	// skips re-renders when getSnapshot returns the same reference — and we
	// mutate `state` in place (e.g. `state.items = loadItems()`), so the
	// state-channel listener firing alone is not enough. Bumping forces any
	// component that subscribes via useAppBump (NotesView reads both
	// channels) to re-render, which is when the new `state.items` array is
	// re-read. Without this, ingest events arriving via the WS URL relay
	// don't surface in the notes feed until the user navigates away and
	// back — the navigation re-mounts the component and re-reads state.
	state.onChange = () => {
		previousOnChange?.()
		for (const l of stateListeners) l()
		bump()
	}

	return {
		state,
		subscribe: (l) => {
			stateListeners.add(l)
			return () => stateListeners.delete(l)
		},
		getSnapshot: () => state,
		bump,
		subscribeBump: (l) => {
			bumpListeners.add(l)
			return () => bumpListeners.delete(l)
		},
		getBump: () => bumpVersion,
	}
}

export function useAppState(store: AppStore): AppState {
	return useSyncExternalStore(store.subscribe, store.getSnapshot)
}

export function useAppBump(store: AppStore): number {
	return useSyncExternalStore(store.subscribeBump, store.getBump)
}
