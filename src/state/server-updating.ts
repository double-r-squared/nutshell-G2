import { useSyncExternalStore } from 'react'
import { getItem, removeItem, setItem } from '../persistence'

// Tracks "server appears to be updating right now." Drives the
// ServerUpdatingOverlay (big modal) and ServerUpdatingBanner (small
// strip at the top of App). Two paths populate this state:
//
//   - Auto-update detection (today): doc-session.ts marks the server
//     disconnected when its WS drops from a previously-authed session.
//     bigOverlayDismissed = true on the auto path so banner-only mode
//     applies (the big overlay is reserved for user-initiated updates).
//   - Manual update (future, when /admin/update lands): the Update
//     button sets the state with bigOverlayDismissed = false so the
//     overlay shows.
//
// On WS reconnect the singleton compares the server's reported version
// to fromVersion. Different → was a real update; transition to
// transient `success` (auto-fades). Same → was a network blip; clear
// silently. Five-minute stale-state timeout clears anything stuck.

const KEY = 'nutshell:server-updating'
const MAX_UPDATE_DURATION_MS = 5 * 60 * 1000
const SUCCESS_FADE_MS = 2_000

export interface UpdatingState {
	startedAt: number
	fromVersion: string
	bigOverlayDismissed: boolean
}

export type ServerUpdatingState =
	| { kind: 'idle' }
	| ({ kind: 'updating' } & UpdatingState)
	| { kind: 'success'; toVersion: string; shownAt: number }

let state: ServerUpdatingState = { kind: 'idle' }
const listeners = new Set<() => void>()
let timeoutHandle: number | null = null

function notify() {
	for (const l of listeners) l()
}

function scheduleStaleTimeout() {
	if (state.kind !== 'updating') return
	if (timeoutHandle != null) window.clearTimeout(timeoutHandle)
	const elapsed = Date.now() - state.startedAt
	const remaining = Math.max(0, MAX_UPDATE_DURATION_MS - elapsed)
	timeoutHandle = window.setTimeout(() => {
		if (
			state.kind === 'updating' &&
			Date.now() - state.startedAt >= MAX_UPDATE_DURATION_MS
		) {
			state = { kind: 'idle' }
			removeItem(KEY)
			notify()
		}
		timeoutHandle = null
	}, remaining)
}

// Read the persisted state from the bridge-backed cache. Called by
// main.tsx AFTER hydratePersistence completes, so the cache is hot.
// Module-load-time initialization can't be used here because ESM
// imports run before main.tsx has a chance to await hydration.
export function initServerUpdatingFromPersistence(): void {
	const raw = getItem(KEY)
	if (!raw) return
	try {
		const parsed = JSON.parse(raw) as UpdatingState
		if (
			!parsed ||
			typeof parsed.startedAt !== 'number' ||
			typeof parsed.fromVersion !== 'string'
		) {
			removeItem(KEY)
			return
		}
		if (Date.now() - parsed.startedAt > MAX_UPDATE_DURATION_MS) {
			removeItem(KEY)
			return
		}
		state = {
			kind: 'updating',
			startedAt: parsed.startedAt,
			fromVersion: parsed.fromVersion,
			// Reopened during update → never show big overlay; banner only.
			bigOverlayDismissed: true,
		}
		// Persist the dismissed flag now that we've made it permanent.
		setItem(KEY, JSON.stringify(state))
		notify()
		scheduleStaleTimeout()
	} catch {
		removeItem(KEY)
	}
}

export function getServerUpdatingState(): ServerUpdatingState {
	return state
}

export function useServerUpdating(): ServerUpdatingState {
	return useSyncExternalStore(
		(l) => {
			listeners.add(l)
			return () => listeners.delete(l)
		},
		getServerUpdatingState,
	)
}

// Called from doc-session on WS-close-after-auth. Sets the updating
// state with bigOverlayDismissed = true (auto-detect path; manual
// update path sets it false explicitly). No-op if we're already
// tracking an update.
export function markServerDisconnected(fromVersion: string | undefined): void {
	if (state.kind === 'updating') return
	const persistedFrom = fromVersion ?? '?'
	state = {
		kind: 'updating',
		startedAt: Date.now(),
		fromVersion: persistedFrom,
		bigOverlayDismissed: true,
	}
	setItem(
		KEY,
		JSON.stringify({
			startedAt: state.startedAt,
			fromVersion: state.fromVersion,
			bigOverlayDismissed: state.bigOverlayDismissed,
		}),
	)
	notify()
	scheduleStaleTimeout()
}

// Called from doc-session on WS-reconnect (welcome received) when the
// session had previously been authed. If the new version differs from
// fromVersion → success state (transient). Otherwise silent clear.
export function markServerReconnected(currentVersion: string | undefined): void {
	if (state.kind !== 'updating') return
	const fromVersion = state.fromVersion
	if (currentVersion && currentVersion !== fromVersion) {
		state = {
			kind: 'success',
			toVersion: currentVersion,
			shownAt: Date.now(),
		}
		removeItem(KEY)
		notify()
		window.setTimeout(() => {
			if (state.kind === 'success' && state.toVersion === currentVersion) {
				state = { kind: 'idle' }
				notify()
			}
		}, SUCCESS_FADE_MS)
	} else {
		state = { kind: 'idle' }
		removeItem(KEY)
		notify()
	}
	if (timeoutHandle != null) {
		window.clearTimeout(timeoutHandle)
		timeoutHandle = null
	}
}

// Called when the user dismisses the big overlay. Banner remains.
export function dismissBigOverlay(): void {
	if (state.kind !== 'updating') return
	state = { ...state, bigOverlayDismissed: true }
	setItem(
		KEY,
		JSON.stringify({
			startedAt: state.startedAt,
			fromVersion: state.fromVersion,
			bigOverlayDismissed: true,
		}),
	)
	notify()
}

// Reserved for the future manual-update path: explicitly set state with
// bigOverlayDismissed = false so the overlay shows.
export function markServerUpdating(fromVersion: string): void {
	state = {
		kind: 'updating',
		startedAt: Date.now(),
		fromVersion,
		bigOverlayDismissed: false,
	}
	setItem(
		KEY,
		JSON.stringify({
			startedAt: state.startedAt,
			fromVersion: state.fromVersion,
			bigOverlayDismissed: false,
		}),
	)
	notify()
	scheduleStaleTimeout()
}
