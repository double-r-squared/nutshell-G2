import { TextContainerProperty } from '@evenrealities/even_hub_sdk'
import type { Item } from '../types'
import { sanitize, trunc, truncBytes, truncLines } from './text-utils'
import {
	getPreviewChars,
	getPreviewLines,
	getTopicSplit,
} from '../client/glasses-layout'
import {
	H,
	W,
	OVW_NAV_ID,
	OVW_PREVIEW_ID,
	OVW_NAV_HEADING_MAX,
	OVW_NAV_ACTIVE_HEADING_MAX,
	OVW_GAP,
	OVERVIEW_WINDOW_SIZE,
	STARTUP_TEXT_BYTES,
} from './constants'

export function overviewSectionLabels(item: Item) {
	return item.sections
		.slice(0, 20)
		.map((s) => trunc(sanitize(s.heading), OVW_NAV_HEADING_MAX))
}

export function overviewNavText(item: Item, activeSection: number): string {
	const sanitizedHeadings = item.sections
		.slice(0, 20)
		.map((s) => sanitize(s.heading))
	if (!sanitizedHeadings.length) return '(no sections)'
	const halfWindow = Math.floor(OVERVIEW_WINDOW_SIZE / 2)
	let start = Math.max(
		0,
		Math.min(
			activeSection - halfWindow,
			sanitizedHeadings.length - OVERVIEW_WINDOW_SIZE,
		),
	)
	let end = Math.min(sanitizedHeadings.length, start + OVERVIEW_WINDOW_SIZE)
	// Reclaim the arrow row when one side has nothing to indicate.
	if (start === 0 && end < sanitizedHeadings.length) {
		end = Math.min(sanitizedHeadings.length, end + 1)
	}
	if (end === sanitizedHeadings.length && start > 0) {
		start = Math.max(0, start - 1)
	}
	const lines: string[] = []
	if (start > 0) lines.push(centeredGlyph('↑'))
	for (let i = start; i < end; i += 1) {
		const active = i === activeSection
		const budget = active ? OVW_NAV_ACTIVE_HEADING_MAX : OVW_NAV_HEADING_MAX
		const name = trunc(sanitizedHeadings[i], budget)
		lines.push(`${active ? '> ' : '  '}${name}`)
	}
	if (end < sanitizedHeadings.length) lines.push(centeredGlyph('↓'))
	return lines.join('\n')
}

function centeredGlyph(glyph: string): string {
	// The nav column's proportional font renders spaces much narrower than
	// heading chars, so naive half-column padding lands near the quarter mark.
	// Doubling the pad gets the glyph visually centered.
	const columnChars = 2 + OVW_NAV_HEADING_MAX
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
	maxLines = getPreviewLines(),
): string {
	const section = item.sections[idx]
	if (!section) return ''
	const header = `${sectionHeader(item, idx)}\n\n`
	const headerLines = header.split('\n').length - 1
	const bodyChars = Math.max(40, maxChars - header.length)
	const bodyLines = Math.max(1, maxLines - headerLines)
	return header + truncLines(sanitize(section.content), bodyLines, bodyChars)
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
			previewText(item, idx, getPreviewChars(), getPreviewLines()),
			STARTUP_TEXT_BYTES,
		),
	})
}
