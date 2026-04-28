import {
	ListContainerProperty,
	ListItemContainerProperty,
	TextContainerProperty,
} from '@evenrealities/even_hub_sdk'
import type { DocListEntry } from '../client/doc-list'
import { getIndentMode } from '../client/glasses-layout'
import { sanitize, trunc } from './text-utils'
import { W, H, HOME_TITLE_H, DOC_HOME_LIST_ID, DOC_HOME_LABEL_MAX } from './constants'

export function docHomeLabels(entries: DocListEntry[]): string[] {
	if (entries.length === 0) return ['(no files)']
	const hasGroups = entries.some((e) => e.kind === 'folder')
	const flat = getIndentMode() === 'flat'
	return entries.map((e) => {
		if (e.kind === 'folder') {
			// Sanitize only the dynamic label — wrapping the whole string
			// strips the leading emoji (sanitize() removes anything outside
			// printable ASCII + box-drawing). Same trick as the home-list
			// `📡 <name>` rows.
			const label = sanitize(e.label)
			return trunc(`📁 ${label}  (${e.fileCount})`, DOC_HOME_LABEL_MAX)
		}
		const indent = !flat && hasGroups && e.file.folder ? '  ' : ''
		return trunc(sanitize(`${indent}${e.file.title || e.file.name}`), DOC_HOME_LABEL_MAX)
	})
}

export function docHomeTitle(text: string): TextContainerProperty {
	return new TextContainerProperty({
		xPosition: 0,
		yPosition: 0,
		width: W,
		height: HOME_TITLE_H,
		borderWidth: 0,
		borderColor: 0,
		borderRadius: 0,
		paddingLength: 6,
		containerName: 'doc-home-title',
		isEventCapture: 0,
		content: sanitize(text),
	})
}

export function docHomeList(entries: DocListEntry[]): ListContainerProperty {
	const names = docHomeLabels(entries)
	return new ListContainerProperty({
		xPosition: 0,
		yPosition: HOME_TITLE_H,
		width: W,
		height: H - HOME_TITLE_H,
		borderWidth: 0,
		borderColor: 5,
		borderRadius: 0,
		paddingLength: 4,
		containerID: DOC_HOME_LIST_ID,
		containerName: 'doc-home',
		isEventCapture: 1,
		itemContainer: new ListItemContainerProperty({
			itemCount: names.length,
			itemWidth: W - 8,
			isItemSelectBorderEn: 1,
			itemName: names,
		}),
	})
}
