// Glasses long-form layout settings — three persisted knobs that
// control how doc-home and the overview screen render. Defaults match
// the previously-hardcoded constants so existing behavior is unchanged
// until the user touches a control.
//
//   indentMode    'auto' | 'flat'   — doc-home file list. Auto = current
//                                     heuristic (folder rows + 2-space
//                                     indent on file rows in mixed mode).
//                                     Flat = never indent regardless.
//
//   topicSplit    px (60..240)      — overview screen's nav/preview
//                                     split. Wider = more chars per
//                                     chapter heading, narrower preview.
//                                     Drives `navHeadingMaxFor()` so the
//                                     per-row truncation cap scales with
//                                     the column.
//
//   previewChars  count (60..400)   — overview preview character budget
//                                     before truncation.
//
// `previewLines` (a logical-newline cap) was removed: it only fired on
// bullet/step/code content and was a no-op on typical paragraph text.
// See stretch-goals.md → "Unified preview-length knob" for a width-
// aware replacement.

import { getItem, setItem } from '../persistence'

export type IndentMode = 'auto' | 'flat'

const INDENT_KEY = 'nutshell:layout:indent-mode'
const SPLIT_KEY = 'nutshell:layout:topic-split'
const CHARS_KEY = 'nutshell:layout:preview-chars'
const TOPIC_CHARS_KEY = 'nutshell:layout:topic-chars'
const CHAT_INPUT_HEIGHT_KEY = 'nutshell:layout:chat-input-height'

export const INDENT_DEFAULT: IndentMode = 'auto'
export const SPLIT_DEFAULT = 144
export const CHARS_DEFAULT = 260
export const TOPIC_CHARS_DEFAULT = 10
// Chat screen — bottom input region height in px. Glasses screen is
// 288 px tall; default of 96 leaves ~190 px above for the prompt
// history. Range 56..200 keeps the history pane usable at the small
// end and the input pane usable at the large end.
export const CHAT_INPUT_HEIGHT_DEFAULT = 96

export const SPLIT_MIN = 60
export const SPLIT_MAX = 240
export const CHARS_MIN = 60
export const CHARS_MAX = 400
export const TOPIC_CHARS_MIN = 4
export const TOPIC_CHARS_MAX = 24
export const CHAT_INPUT_HEIGHT_MIN = 56
export const CHAT_INPUT_HEIGHT_MAX = 200

function clamp(n: number, min: number, max: number): number {
	return Math.min(Math.max(n, min), max)
}

function readInt(key: string, fallback: number, min: number, max: number): number {
	const raw = getItem(key)
	if (raw == null) return fallback
	const n = Number.parseInt(raw, 10)
	if (!Number.isFinite(n)) return fallback
	return clamp(n, min, max)
}

export function getIndentMode(): IndentMode {
	return getItem(INDENT_KEY) === 'flat' ? 'flat' : INDENT_DEFAULT
}

export function setIndentMode(value: IndentMode): void {
	setItem(INDENT_KEY, value)
}

export function getTopicSplit(): number {
	return readInt(SPLIT_KEY, SPLIT_DEFAULT, SPLIT_MIN, SPLIT_MAX)
}

export function setTopicSplit(value: number): void {
	setItem(SPLIT_KEY, String(clamp(Math.floor(value), SPLIT_MIN, SPLIT_MAX)))
}

export function getPreviewChars(): number {
	return readInt(CHARS_KEY, CHARS_DEFAULT, CHARS_MIN, CHARS_MAX)
}

export function setPreviewChars(value: number): void {
	setItem(CHARS_KEY, String(clamp(Math.floor(value), CHARS_MIN, CHARS_MAX)))
}

export function getChatInputHeight(): number {
	return readInt(
		CHAT_INPUT_HEIGHT_KEY,
		CHAT_INPUT_HEIGHT_DEFAULT,
		CHAT_INPUT_HEIGHT_MIN,
		CHAT_INPUT_HEIGHT_MAX,
	)
}

export function setChatInputHeight(value: number): void {
	setItem(
		CHAT_INPUT_HEIGHT_KEY,
		String(clamp(Math.floor(value), CHAT_INPUT_HEIGHT_MIN, CHAT_INPUT_HEIGHT_MAX)),
	)
}

// Per-row character cap for the overview chapter nav. User-tunable via
// the Layout settings card so the truncation point can be dialed in
// independently of the column-width slider — the proportional font
// makes any auto-derivation off in practice for at least some
// projects, and the user has a tighter feedback loop with a direct
// knob than they would with a calibration constant. Default of 10
// matches the historical hardcoded value at the default split width.
export function getTopicChars(): number {
	return readInt(TOPIC_CHARS_KEY, TOPIC_CHARS_DEFAULT, TOPIC_CHARS_MIN, TOPIC_CHARS_MAX)
}

export function setTopicChars(value: number): void {
	setItem(
		TOPIC_CHARS_KEY,
		String(clamp(Math.floor(value), TOPIC_CHARS_MIN, TOPIC_CHARS_MAX)),
	)
}
