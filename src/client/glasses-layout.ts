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
//
//   previewChars  count (60..400)   — overview preview character budget
//                                     before truncation.
//
//   previewLines  count (3..14)     — overview preview line budget. The
//                                     preview container has fixed
//                                     height; both caps must keep
//                                     content from overflowing or the
//                                     SDK turns it scrollable, which
//                                     eats the bottom-trigger gesture.
//
// See stretch-goals.md → "Unified preview-length knob" for the
// follow-up plan that collapses the two preview caps into one
// width-aware knob.

import { getItem, setItem } from '../persistence'

export type IndentMode = 'auto' | 'flat'

const INDENT_KEY = 'nutshell:layout:indent-mode'
const SPLIT_KEY = 'nutshell:layout:topic-split'
const CHARS_KEY = 'nutshell:layout:preview-chars'
const LINES_KEY = 'nutshell:layout:preview-lines'

export const INDENT_DEFAULT: IndentMode = 'auto'
export const SPLIT_DEFAULT = 144
export const CHARS_DEFAULT = 260
export const LINES_DEFAULT = 10

export const SPLIT_MIN = 60
export const SPLIT_MAX = 240
export const CHARS_MIN = 60
export const CHARS_MAX = 400
export const LINES_MIN = 3
export const LINES_MAX = 14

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

export function getPreviewLines(): number {
	return readInt(LINES_KEY, LINES_DEFAULT, LINES_MIN, LINES_MAX)
}

export function setPreviewLines(value: number): void {
	setItem(LINES_KEY, String(clamp(Math.floor(value), LINES_MIN, LINES_MAX)))
}
