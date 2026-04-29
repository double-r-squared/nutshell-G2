import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'

// Bridge-backed key/value cache. The Even Hub WebView wipes window.localStorage
// between app sessions, so anything that needs to survive an exit must go through
// bridge.setLocalStorage / bridge.getLocalStorage. We keep a sync in-memory mirror
// so the rest of the app can stay sync-API.

const cache = new Map<string, string>()
let bridge: EvenAppBridge | null = null
let pendingWrites: Promise<unknown>[] = []

// Diagnostic: keys whose size (and write outcome) we want surfaced to the
// Connection log so we can confirm the bridge is actually accepting them.
// Items is the only persisted value that grows large, so it's the prime
// suspect for silent bridge failures.
const VERBOSE_KEYS = new Set<string>(['universal-reader:items'])

const PERSISTED_KEYS = [
	'universal-reader:items',
	'universal-reader:recent-id',
	'universal-reader:openrouter-key',
	'nutshell:openrouter-model',
	'nutshell:server-updating',
	'nutshell:demo-purged',
	'nutshell:welcome-dismissed',
	'nutshell:doc-servers',
	'nutshell:doc-group-folders',
	'nutshell:use-server-llm',
	'nutshell:hard-prefer-local',
	'nutshell:local-retry-count',
	'head-gesture:pitch-axis',
	'head-gesture:pitch-sign-down',
	'head-gesture:look-up-enabled',
	'head-gesture:look-down-enabled',
	'nutshell:layout:indent-mode',
	'nutshell:layout:topic-split',
	'nutshell:layout:preview-chars',
	'nutshell:layout:topic-chars',
	'nutshell:layout:chat-input-height',
	'nutshell:sessions:items',
	'nutshell:tab',
] as const

function fmtBytes(n: number): string {
	if (n < 1024) return `${n} B`
	if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
	return `${(n / 1024 / 1024).toFixed(2)} MB`
}

function byteSize(s: string): number {
	try {
		return new TextEncoder().encode(s).length
	} catch {
		return s.length
	}
}

export async function hydratePersistence(b: EvenAppBridge): Promise<void> {
	bridge = b
	const summary: string[] = []
	for (const key of PERSISTED_KEYS) {
		let fromBridge = ''
		try {
			fromBridge = (await b.getLocalStorage(key)) ?? ''
		} catch (err) {
			console.warn(`[persistence] bridge read failed for ${key}:`, err)
		}
		if (fromBridge) {
			cache.set(key, fromBridge)
			if (VERBOSE_KEYS.has(key)) {
				summary.push(`${key}=${fmtBytes(byteSize(fromBridge))}`)
			}
			continue
		}
		const fromBrowser = safeGet(key)
		if (fromBrowser) {
			cache.set(key, fromBrowser)
			b.setLocalStorage(key, fromBrowser).catch(() => {})
			if (VERBOSE_KEYS.has(key)) {
				summary.push(`${key}=fallback-browser:${fmtBytes(byteSize(fromBrowser))}`)
			}
		} else if (VERBOSE_KEYS.has(key)) {
			summary.push(`${key}=empty`)
		}
	}
	console.info(`[persistence] hydrated — ${summary.length ? summary.join(', ') : 'no verbose keys'}`)

	// Diagnostic probe: write a synthetic ~20 KB blob with completely inert
	// content under a separate key. Next launch we read it back to learn
	// whether this size-class durably persists. Independent of the items
	// path, so size is the only variable.
	void runSizeProbe(b)
}

const PROBE_KEY = 'nutshell:probe-blob'
const PROBE_TARGET_BYTES = 20 * 1024

async function runSizeProbe(b: EvenAppBridge): Promise<void> {
	let prior = ''
	try {
		prior = (await b.getLocalStorage(PROBE_KEY)) ?? ''
	} catch {}
	const priorBytes = byteSize(prior)
	if (priorBytes > 0) {
		// Parse the trailing tag we wrote last session if present
		const tagIdx = prior.lastIndexOf('|')
		const tag = tagIdx > 0 ? prior.slice(tagIdx + 1) : '(no tag)'
		console.info(
			`[probe] survived from previous session — ${fmtBytes(priorBytes)} (tag=${tag})`,
		)
	} else {
		console.info(`[probe] no prior probe value (first run, or last write didn't survive)`)
	}

	// Write a fresh probe payload: inert padding + a launch tag we can use
	// to confirm it's the same value next session, not stale leftovers.
	const tag = `t${Date.now().toString(36)}`
	const padding = 'x'.repeat(Math.max(0, PROBE_TARGET_BYTES - tag.length - 1))
	const payload = `${padding}|${tag}`
	const expectedBytes = byteSize(payload)
	const startedAt = performance.now()
	try {
		const result = await b.setLocalStorage(PROBE_KEY, payload)
		const ms = Math.round(performance.now() - startedAt)
		if (result === false) {
			console.warn(
				`[probe] write returned FALSE — host rejected ${fmtBytes(expectedBytes)} (tag=${tag})`,
			)
			return
		}
		const echo = (await b.getLocalStorage(PROBE_KEY)) ?? ''
		const echoBytes = byteSize(echo)
		if (echoBytes !== expectedBytes) {
			console.warn(
				`[probe] read-back MISMATCH — wrote ${fmtBytes(expectedBytes)} got ${fmtBytes(echoBytes)} (tag=${tag}, ${ms} ms)`,
			)
		} else {
			console.info(
				`[probe] write ok+verified — ${fmtBytes(expectedBytes)} (tag=${tag}, ${ms} ms). Confirm survival on next launch.`,
			)
		}
	} catch (err) {
		console.warn(`[probe] write THREW (tag=${tag}):`, err)
	}
}

export function getItem(key: string): string | null {
	if (cache.has(key)) return cache.get(key) ?? null
	return safeGet(key)
}

export function setItem(key: string, value: string): void {
	cache.set(key, value)
	safeSet(key, value)
	if (bridge) {
		const verbose = VERBOSE_KEYS.has(key)
		const sizeLabel = verbose ? fmtBytes(byteSize(value)) : ''
		const expectedBytes = byteSize(value)
		const startedAt = verbose ? performance.now() : 0
		const b = bridge
		const p = b.setLocalStorage(key, value).then(
			async (result) => {
				const ms = Math.round(performance.now() - startedAt)
				// The SDK's setLocalStorage resolves to a boolean. `false` means
				// the host accepted the call but did not store the value (the
				// most likely cause of items disappearing between sessions).
				if (result === false) {
					console.warn(
						`[persistence] bridge write returned FALSE for ${key}` +
							(verbose ? ` (${sizeLabel})` : '') +
							' — host rejected the value',
					)
					return
				}
				if (verbose) {
					// Immediately read it back. If the bridge wrote and read disagree
					// on size, the host is silently truncating or dropping.
					try {
						const echoed = (await b.getLocalStorage(key)) ?? ''
						const echoBytes = byteSize(echoed)
						if (echoBytes !== expectedBytes) {
							console.warn(
								`[persistence] bridge read-back MISMATCH for ${key} — ` +
									`wrote ${fmtBytes(expectedBytes)} got ${fmtBytes(echoBytes)} (${ms} ms)`,
							)
						} else {
							console.info(
								`[persistence] bridge write ok+verified — ${key} (${sizeLabel}, ${ms} ms)`,
							)
						}
					} catch (err) {
						console.warn(
							`[persistence] bridge read-back FAILED for ${key} (${sizeLabel}):`,
							err,
						)
					}
				}
			},
			(err: unknown) => {
				console.warn(
					`[persistence] bridge write THREW for ${key}` +
						(verbose ? ` (${sizeLabel})` : '') +
						':',
					err,
				)
			},
		)
		pendingWrites.push(p)
	}
}

export function removeItem(key: string): void {
	cache.delete(key)
	safeRemove(key)
	if (bridge) {
		const p = bridge.setLocalStorage(key, '').catch((err: unknown) => {
			console.warn(`[persistence] bridge remove failed for ${key}:`, err)
		})
		pendingWrites.push(p)
	}
}

// Await any bridge writes that are still in flight. Call this before showing
// "saved" confirmations or before the user may close the app, so newly-written
// items actually make it to persistent storage.
export async function flushPersistence(): Promise<void> {
	const current = pendingWrites
	pendingWrites = []
	await Promise.all(current)
}

function safeGet(key: string): string | null {
	try {
		return window.localStorage.getItem(key)
	} catch {
		return null
	}
}

function safeSet(key: string, value: string): void {
	try {
		window.localStorage.setItem(key, value)
	} catch {}
}

function safeRemove(key: string): void {
	try {
		window.localStorage.removeItem(key)
	} catch {}
}
