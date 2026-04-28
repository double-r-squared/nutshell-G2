import { useSyncExternalStore } from 'react'
import type { IngestStatus } from '../components/IngestStatus'

// Process-wide IngestStatus slot. Multiple paths trigger ingest — the
// URL input in NotesView, file uploads, AND the WS-driven URL relay
// from the browser extension that runs in main.tsx — and all of them
// should drive the same loading-hero / success / error chip the user
// sees in the notes feed.
//
// Before this lived as `useState` inside NotesView, which meant
// extension-relayed ingests left the chip stuck on `idle` because the
// WS handler had no reference to the React-tree setter.
//
// React reads via `useIngestStatus()`. Anyone (component or imperative
// caller) writes via `setIngestStatus(next)`.

let current: IngestStatus = { kind: 'idle' }
const listeners = new Set<() => void>()

export function getIngestStatus(): IngestStatus {
	return current
}

export function setIngestStatus(next: IngestStatus): void {
	current = next
	for (const l of listeners) l()
}

export function subscribeIngestStatus(l: () => void): () => void {
	listeners.add(l)
	return () => listeners.delete(l)
}

export function useIngestStatus(): IngestStatus {
	return useSyncExternalStore(subscribeIngestStatus, getIngestStatus)
}
