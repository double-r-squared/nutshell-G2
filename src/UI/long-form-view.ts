import { TextContainerProperty } from '@evenrealities/even_hub_sdk'
import type { Item } from '../types'
import { sanitize, trunc, truncBytes } from './text-utils'
import {
	getPreviewChars,
	getTopicChars,
	getTopicSplit,
} from '../client/glasses-layout'
import {
	H,
	W,
	OVW_NAV_ID,
	OVW_PREVIEW_ID,
	OVW_GAP,
	OVERVIEW_WINDOW_SIZE,
	STARTUP_TEXT_BYTES,
} from './constants'

export function overviewSectionLabels(item: Item) {
	const cap = getTopicChars()
	return item.sections
		.slice(0, 20)
		.map((s) => trunc(sanitize(s.heading), cap))
}

export function overviewNavText(item: Item, activeSection: number): string {
	const sanitizedHeadings = item.sections
		.slice(0, 20)
		.map((s) => sanitize(s.heading))
	if (!sanitizedHeadings.length) return '(no sections)'
	return windowedNavText(sanitizedHeadings, activeSection, OVERVIEW_WINDOW_SIZE)
}

// Windowed list-nav formatter used by both the overview screen and
// the chat-list topic nav. Active row is prefixed with `> `, others
// with two spaces; if the window is offset from the start/end of the
// list, an `↑` / `↓` glyph row signals there's more above or below.
// Truncation cap is the user-tunable getTopicChars() so both surfaces
// share the same column-width budget.
export function windowedNavText(
	labels: string[],
	activeIdx: number,
	windowSize: number,
): string {
	if (!labels.length) return ''
	const headingMax = getTopicChars()
	const halfWindow = Math.floor(windowSize / 2)
	let start = Math.max(
		0,
		Math.min(activeIdx - halfWindow, labels.length - windowSize),
	)
	let end = Math.min(labels.length, start + windowSize)
	if (start === 0 && end < labels.length) {
		end = Math.min(labels.length, end + 1)
	}
	if (end === labels.length && start > 0) {
		start = Math.max(0, start - 1)
	}
	const lines: string[] = []
	if (start > 0) lines.push(centeredGlyph('↑', headingMax))
	for (let i = start; i < end; i += 1) {
		const active = i === activeIdx
		const name = trunc(labels[i], headingMax)
		lines.push(`${active ? '> ' : '  '}${name}`)
	}
	if (end < labels.length) lines.push(centeredGlyph('↓', headingMax))
	return lines.join('\n')
}

function centeredGlyph(glyph: string, headingMax: number): string {
	// The nav column's proportional font renders spaces much narrower than
	// heading chars, so naive half-column padding lands near the quarter mark.
	// Doubling the pad gets the glyph visually centered.
	const columnChars = 2 + headingMax
	const pad = Math.max(0, Math.floor((columnChars - glyph.length) / 2)) * 2
	return `${' '.repeat(pad)}${glyph}`
}

export function overviewNav(item: Item, idx: number): TextContainerProperty {
	const names = overviewSectionLabels(item)
	const split = getTopicSplit()
	return new TextContainerProperty({
		xPosition: 0,
		yPosition: 0,
		width: split - OVW_GAP,
		height: H,
		borderWidth: 1,
		borderColor: 8,
		borderRadius: 12,
		paddingLength: 4,
		containerID: OVW_NAV_ID,
		containerName: 'sections',
		isEventCapture: 0,
		content: truncBytes(
			names.length ? overviewNavText(item, idx) : '(no sections)',
			STARTUP_TEXT_BYTES,
		),
	})
}

export function sectionHeader(item: Item, idx: number): string {
	const section = item.sections[idx]
	if (!section) return sanitize(item.title)
	const heading = sanitize(section.heading)
	return item.sections.length > 1
		? `[${idx + 1}/${item.sections.length}] - ${heading}`
		: heading
}

export function previewText(
	item: Item,
	idx: number,
	maxChars = getPreviewChars(),
): string {
	const section = item.sections[idx]
	if (!section) return ''
	const header = `${sectionHeader(item, idx)}\n\n`
	const bodyChars = Math.max(40, maxChars - header.length)
	return header + trunc(sanitize(section.content), bodyChars)
}

export function overviewPreview(item: Item, idx: number): TextContainerProperty {
	const split = getTopicSplit()
	return new TextContainerProperty({
		xPosition: split + OVW_GAP,
		yPosition: 0,
		width: W - split - OVW_GAP,
		height: H,
		borderWidth: 0,
		borderColor: 5,
		borderRadius: 0,
		paddingLength: 4,
		containerID: OVW_PREVIEW_ID,
		containerName: 'preview',
		isEventCapture: 1,
		content: truncBytes(
			previewText(item, idx, getPreviewChars()),
			STARTUP_TEXT_BYTES,
		),
	})
}
