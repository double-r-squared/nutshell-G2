// Persisted user preferences for the Voice-to-text Settings card.
// Stored in bridge persistence so they survive a webview repackage,
// same as the Claude Code default-model preference.

import { getItem, setItem } from '../persistence'

// ── Provider preference ─────────────────────────────────────────────────────

export type TranscribeProvider = 'auto' | 'server' | 'cloud'

const PROVIDER_KEY = 'nutshell:stt:provider'

export function getTranscribeProvider(): TranscribeProvider {
	const raw = getItem(PROVIDER_KEY)
	if (raw === 'server' || raw === 'cloud') return raw
	return 'auto'
}

export function setTranscribeProvider(v: TranscribeProvider): void {
	setItem(PROVIDER_KEY, v)
}

// ── Cloud fallback (when provider = 'auto') ─────────────────────────────────

const CLOUD_FALLBACK_KEY = 'nutshell:stt:cloud-fallback'

export function getCloudFallbackEnabled(): boolean {
	const raw = getItem(CLOUD_FALLBACK_KEY)
	return raw === 'true'
}

export function setCloudFallbackEnabled(v: boolean): void {
	setItem(CLOUD_FALLBACK_KEY, v ? 'true' : 'false')
}

// ── Whisper model preference ────────────────────────────────────────────────
//
// Server-side faster-whisper model. Picked by the daemon on first
// stream. Mid-process model switches require daemon respawn, which
// the server doesn't currently auto-handle — the daemon honors the
// FIRST session's model choice for its lifetime. Documented limitation
// for v1; respawn-on-change is a follow-up.

export interface WhisperModelChoice {
	id: string
	label: string
	hint: string
}

export const WHISPER_MODELS: WhisperModelChoice[] = [
	{ id: 'tiny',     label: 'Tiny',     hint: '~75MB · realtime · lower accuracy' },
	{ id: 'base',     label: 'Base',     hint: '~140MB · realtime · good for dictation (default)' },
	{ id: 'small',    label: 'Small',    hint: '~460MB · ~realtime · better accuracy' },
	{ id: 'medium',   label: 'Medium',   hint: '~1.5GB · slower · near gold-standard' },
	{ id: 'large-v3', label: 'Large v3', hint: '~3GB · slowest · best accuracy' },
]

const MODEL_KEY = 'nutshell:stt:model'

export function getWhisperModel(): string | undefined {
	const raw = getItem(MODEL_KEY)
	return raw || undefined
}

export function setWhisperModel(v: string | undefined): void {
	setItem(MODEL_KEY, v || '')
}

// ── VAD silence threshold (ms) ──────────────────────────────────────────────
//
// Auto-pause delay — how long the user has to be silent before VAD
// stops the recording on its own. Manual single-tap pause still
// works alongside this. 0 = disable VAD auto-stop entirely.

const VAD_SILENCE_KEY = 'nutshell:stt:vad-silence-ms'
export const VAD_SILENCE_DEFAULT_MS = 1500
export const VAD_SILENCE_MIN_MS = 0
export const VAD_SILENCE_MAX_MS = 3000

export function getVadSilenceMs(): number {
	const raw = getItem(VAD_SILENCE_KEY)
	if (!raw) return VAD_SILENCE_DEFAULT_MS
	const n = Number.parseInt(raw, 10)
	if (!Number.isFinite(n) || n < VAD_SILENCE_MIN_MS || n > VAD_SILENCE_MAX_MS) {
		return VAD_SILENCE_DEFAULT_MS
	}
	return n
}

export function setVadSilenceMs(v: number): void {
	const clamped = Math.max(VAD_SILENCE_MIN_MS, Math.min(VAD_SILENCE_MAX_MS, v))
	setItem(VAD_SILENCE_KEY, String(clamped))
}

// ── Auto-send when speech ends ──────────────────────────────────────────────
//
// Off (default): VAD pauses, user reviews + taps to send. Safer.
// On: VAD pause auto-commits the prompt. Less interaction. Riskier
// if Whisper mis-hears, since a wasted prompt costs tokens / latency.

const AUTO_SEND_KEY = 'nutshell:stt:auto-send'

export function getAutoSendOnPause(): boolean {
	const raw = getItem(AUTO_SEND_KEY)
	return raw === 'true'
}

export function setAutoSendOnPause(v: boolean): void {
	setItem(AUTO_SEND_KEY, v ? 'true' : 'false')
}
