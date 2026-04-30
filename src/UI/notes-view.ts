import {
	ListContainerProperty,
	ListItemContainerProperty,
	TextContainerProperty,
} from '@evenrealities/even_hub_sdk'
import type { Item } from '../types'
import { formatRelative } from '../format'
import { sanitize, trunc } from './text-utils'
import {
	W,
	H,
	NOTES_LIST_ID,
	NOTES_TITLE_ID,
	TITLE_BAR_H,
	ITEM_NAME_MAX,
} from './constants'

const STAMP_COL = 10 // char-width of the timestamp column on the left.

export function notesListLabels(items: Item[], serverLabels: string[] = []) {
	const noteLabels = items.slice(0, 20).map((it) => {
		const stamp = formatRelative(it.lastActiveAt ?? it.createdAt)
		const budget = Math.max(8, ITEM_NAME_MAX - STAMP_COL - 3)
		const title = trunc(sanitize(it.title), budget)
		return `${stamp.padEnd(STAMP_COL)} · ${title}`
	})
	// Projects come first so a small project list sits above the rolling
	// notes feed and is always at-hand. Indexing in `handleNotesList`
	// mirrors this: idx < projects.length → project, else → note.
	return [...serverLabels, ...noteLabels]
}

export function notesTitle(): TextContainerProperty {
	return new TextContainerProperty({
		xPosition: 0,
		yPosition: 0,
		width: W,
		height: TITLE_BAR_H,
		borderWidth: 0,
		borderColor: 0,
		borderRadius: 0,
		paddingLength: 6,
		containerID: NOTES_TITLE_ID,
		containerName: 'title',
		isEventCapture: 0,
		content: 'nutshell',
	})
}

export function notesList(items: Item[], serverLabels: string[] = []): ListContainerProperty {
	const names = notesListLabels(items, serverLabels)
	return new ListContainerProperty({
		xPosition: 0,
		yPosition: TITLE_BAR_H,
		width: W,
		height: H - TITLE_BAR_H,
		borderWidth: 0,
		borderColor: 5,
		borderRadius: 0,
		paddingLength: 4,
		containerID: NOTES_LIST_ID,
		containerName: 'notes',
		isEventCapture: 1,
		itemContainer: new ListItemContainerProperty({
			itemCount: names.length || 1,
			itemWidth: W - 8,
			isItemSelectBorderEn: 1,
			itemName: names.length ? names : ['(no items yet)'],
		}),
	})
}
