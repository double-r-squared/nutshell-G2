import { TextContainerProperty } from '@evenrealities/even_hub_sdk'
import type { Item } from '../types'
import {
	byteLength,
	sanitize,
	sliceWithinBytes,
	trunc,
	truncBytes,
} from './text-utils'
import { sectionHeader } from './long-form-view'
import {
	H,
	W,
	READ_TEXT_ID,
	READING_CHARS,
	READING_PAGE_BYTES,
} from './constants'

function readingSectionHeader(item: Item, idx: number) {
	return sectionHeader(item, idx)
}

function splitReadingSection(
	item: Item,
	idx: number,
	maxChars = READING_CHARS,
) {
	const section = item.sections[idx]
	const header = readingSectionHeader(item, idx)
	if (!section)
		return [truncBytes(trunc(header, maxChars), READING_PAGE_BYTES)]

	const prefix = `${header}\n\n`
	const prefixBytes = byteLength(prefix)
	if (prefixBytes >= READING_PAGE_BYTES)
		return [truncBytes(trunc(header, maxChars), READING_PAGE_BYTES)]

	const content = sanitize(section.content).trim()
	if (!content) return [header]

	const room = Math.min(
		maxChars - prefix.length,
		READING_PAGE_BYTES - prefixBytes,
	)
	const pages: string[] = []
	let cursor = 0

	while (cursor < content.length) {
		const remaining = content.slice(cursor)
		if (byteLength(remaining) <= room) {
			pages.push(`${header}\n\n${remaining}`)
			break
		}

		const raw = sliceWithinBytes(remaining, room)
		const paragraphBreak = raw.lastIndexOf('\n\n')
		const lineBreak = raw.lastIndexOf('\n')
		const wordBreak = raw.lastIndexOf(' ')
		let splitAt = Math.max(
			paragraphBreak >= 0 ? paragraphBreak + 2 : -1,
			lineBreak + 1,
			wordBreak + 1,
		)

		// Avoid tiny tail pages by falling back to the hard limit when no decent break exists.
		if (splitAt < Math.floor(raw.length * 0.6)) splitAt = raw.length

		const chunk = remaining.slice(0, splitAt).trimEnd()
		pages.push(`${header}\n\n${chunk || raw}`)
		cursor += splitAt
		while (cursor < content.length && /\s/.test(content[cursor] ?? ''))
			cursor += 1
	}

	return pages.length ? pages : [header]
}

function buildForwardReadingPages(item: Item, startSectionIndex: number) {
	const start = Math.min(
		Math.max(startSectionIndex, 0),
		Math.max(0, item.sections.length - 1),
	)
	const pages: string[] = []
	let current = ''

	for (let idx = start; idx < item.sections.length; idx += 1) {
		const chunks = splitReadingSection(item, idx)
		for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex += 1) {
			const chunk = chunks[chunkIndex]
			if (!current) {
				current = chunk
				continue
			}
			const combined = `${current}\n\n${chunk}`
			if (
				chunkIndex === 0 &&
				byteLength(combined) <= READING_PAGE_BYTES
			) {
				current = combined
				continue
			}
			pages.push(current)
			current = chunk
		}
	}

	if (current) pages.push(current)
	return pages.length ? pages : [truncBytes(item.title, READING_PAGE_BYTES)]
}

function buildBackwardReadingPages(item: Item, startSectionIndex: number) {
	const start = Math.min(
		Math.max(startSectionIndex, 0),
		Math.max(0, item.sections.length),
	)
	const pages: string[] = []
	let current = ''

	for (let idx = start - 1; idx >= 0; idx -= 1) {
		const chunks = splitReadingSection(item, idx)
		for (
			let chunkIndex = chunks.length - 1;
			chunkIndex >= 0;
			chunkIndex -= 1
		) {
			const chunk = chunks[chunkIndex]
			if (!current) {
				current = chunk
				continue
			}
			const combined = `${chunk}\n\n${current}`
			if (
				chunkIndex === chunks.length - 1 &&
				byteLength(combined) <= READING_PAGE_BYTES
			) {
				current = combined
				continue
			}
			pages.push(current)
			current = chunk
		}
	}

	if (current) pages.push(current)
	return pages
}

function readingWindow(item: Item, startSectionIndex: number) {
	const backwardPages = buildBackwardReadingPages(item, startSectionIndex)
	const forwardPages = buildForwardReadingPages(item, startSectionIndex)
	return {
		backwardPages,
		forwardPages,
		minPageIndex: -backwardPages.length,
		maxPageIndex: forwardPages.length - 1,
	}
}

export function readingPage(
	item: Item,
	startSectionIndex: number,
	pageIndex: number,
) {
	const window = readingWindow(item, startSectionIndex)
	const clamped = Math.min(
		Math.max(pageIndex, window.minPageIndex),
		window.maxPageIndex,
	)
	if (clamped >= 0) {
		return {
			content: window.forwardPages[clamped],
			pageIndex: clamped,
			minPageIndex: window.minPageIndex,
			maxPageIndex: window.maxPageIndex,
		}
	}
	return {
		content: window.backwardPages[Math.abs(clamped) - 1],
		pageIndex: clamped,
		minPageIndex: window.minPageIndex,
		maxPageIndex: window.maxPageIndex,
	}
}

export function readingContainer(text: string): TextContainerProperty {
	return new TextContainerProperty({
		xPosition: 0,
		yPosition: 0,
		width: W,
		height: H,
		borderWidth: 0,
		borderColor: 5,
		borderRadius: 0,
		paddingLength: 6,
		containerID: READ_TEXT_ID,
		containerName: 'reading',
		isEventCapture: 1,
		content: text,
	})
}

export function readingBackground(
	text: string,
	height: number = H,
	yPosition: number = 0,
): TextContainerProperty {
	return new TextContainerProperty({
		xPosition: 0,
		yPosition,
		width: W,
		height,
		borderWidth: 0,
		borderColor: 5,
		borderRadius: 0,
		paddingLength: 6,
		containerID: READ_TEXT_ID,
		containerName: 'reading',
		isEventCapture: 0,
		content: text,
	})
}

export function fullDocumentText(item: Item): string {
	return item.sections
		.map((s) => `## ${s.heading}\n\n${s.content}`)
		.join('\n\n')
}
