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
	HOME_LIST_ID,
	HOME_TITLE_ID,
	HOME_TITLE_H,
	ITEM_NAME_MAX,
} from './constants'

const STAMP_COL = 10 // char-width of the timestamp column on the left.

export function homeListLabels(items: Item[], serverLabels: string[] = []) {
	const noteLabels = items.slice(0, 20).map((it) => {
		const stamp = formatRelative(it.lastActiveAt ?? it.createdAt)
		const budget = Math.max(8, ITEM_NAME_MAX - STAMP_COL - 3)
		const title = trunc(sanitize(it.title), budget)
		return `${stamp.padEnd(STAMP_COL)} · ${title}`
	})
	// Projects come first so a small project list sits above the rolling
	// notes feed and is always at-hand. Indexing in `handleHomeList`
	// mirrors this: idx < projects.length → project, else → note.
	return [...serverLabels, ...noteLabels]
}

export function homeTitle(): TextContainerProperty {
	return new TextContainerProperty({
		xPosition: 0,
		yPosition: 0,
		width: W,
		height: HOME_TITLE_H,
		borderWidth: 0,
		borderColor: 0,
		borderRadius: 0,
		paddingLength: 6,
		containerID: HOME_TITLE_ID,
		containerName: 'title',
		isEventCapture: 0,
		content: 'nutshell',
	})
}

export function homeList(items: Item[], serverLabels: string[] = []): ListContainerProperty {
	const names = homeListLabels(items, serverLabels)
	return new ListContainerProperty({
		xPosition: 0,
		yPosition: HOME_TITLE_H,
		width: W,
		height: H - HOME_TITLE_H,
		borderWidth: 0,
		borderColor: 5,
		borderRadius: 0,
		paddingLength: 4,
		containerID: HOME_LIST_ID,
		containerName: 'home',
		isEventCapture: 1,
		itemContainer: new ListItemContainerProperty({
			itemCount: names.length || 1,
			itemWidth: W - 8,
			isItemSelectBorderEn: 1,
			itemName: names.length ? names : ['(no items yet)'],
		}),
	})
}
