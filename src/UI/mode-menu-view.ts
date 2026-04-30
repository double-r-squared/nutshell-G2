import {
	ListContainerProperty,
	ListItemContainerProperty,
	TextContainerProperty,
} from '@evenrealities/even_hub_sdk'
import { W, H, TITLE_BAR_H, MODE_MENU_LIST_ID } from './constants'

export const MODE_MENU_DOC = 1

const ITEMS = ['  📝 Local Notes', '  📡 Doc Servers']

export function modeMenuLabels(): string[] {
	return ITEMS
}

export function modeMenuTitle(): TextContainerProperty {
	return new TextContainerProperty({
		xPosition: 0,
		yPosition: 0,
		width: W,
		height: TITLE_BAR_H,
		borderWidth: 0,
		borderColor: 0,
		borderRadius: 0,
		paddingLength: 6,
		containerName: 'mode-menu-title',
		isEventCapture: 0,
		content: 'nutshell',
	})
}

export function modeMenuList(): ListContainerProperty {
	return new ListContainerProperty({
		xPosition: 0,
		yPosition: TITLE_BAR_H,
		width: W,
		height: H - TITLE_BAR_H,
		borderWidth: 0,
		borderColor: 5,
		borderRadius: 0,
		paddingLength: 4,
		containerID: MODE_MENU_LIST_ID,
		containerName: 'mode-menu',
		isEventCapture: 1,
		itemContainer: new ListItemContainerProperty({
			itemCount: ITEMS.length,
			itemWidth: W - 8,
			isItemSelectBorderEn: 1,
			itemName: ITEMS,
		}),
	})
}
