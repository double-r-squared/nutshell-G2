import {
	ListContainerProperty,
	ListItemContainerProperty,
	TextContainerProperty,
} from '@evenrealities/even_hub_sdk'
import type { ServerEntry } from '../types'
import type { DocSessionState } from '../client/doc-session'
import { sanitize, trunc } from './text-utils'
import { W, H, HOME_TITLE_H, REMOTE_LIST_ID, REMOTE_LABEL_MAX } from './constants'

export function remoteListLabels(
	servers: ServerEntry[],
	sessions: Map<string, DocSessionState>,
): string[] {
	if (servers.length === 0) return ['(no servers — add in Settings)']
	return servers.map((s) => {
		const state = sessions.get(s.id)
		const dot =
			state?.status === 'connected' ? '●' : state?.status === 'error' ? '!' : '○'
		const fileCount =
			state?.status === 'connected'
				? ` (${state.projects.reduce((sum, p) => sum + p.fileCount, 0)})`
				: ''
		return trunc(sanitize(`${dot} ${s.name}${fileCount}`), REMOTE_LABEL_MAX)
	})
}

export function remoteListTitle(): TextContainerProperty {
	return new TextContainerProperty({
		xPosition: 0,
		yPosition: 0,
		width: W,
		height: HOME_TITLE_H,
		borderWidth: 0,
		borderColor: 0,
		borderRadius: 0,
		paddingLength: 6,
		containerName: 'remote-list-title',
		isEventCapture: 0,
		content: 'Doc Servers',
	})
}

export function remoteList(
	servers: ServerEntry[],
	sessions: Map<string, DocSessionState>,
): ListContainerProperty {
	const names = remoteListLabels(servers, sessions)
	return new ListContainerProperty({
		xPosition: 0,
		yPosition: HOME_TITLE_H,
		width: W,
		height: H - HOME_TITLE_H,
		borderWidth: 0,
		borderColor: 5,
		borderRadius: 0,
		paddingLength: 4,
		containerID: REMOTE_LIST_ID,
		containerName: 'remote-list',
		isEventCapture: 1,
		itemContainer: new ListItemContainerProperty({
			itemCount: names.length,
			itemWidth: W - 8,
			isItemSelectBorderEn: 1,
			itemName: names,
		}),
	})
}
