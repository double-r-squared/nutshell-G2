import { TextContainerProperty } from '@evenrealities/even_hub_sdk'
import { sanitize } from './text-utils'
import { ASK_TEXT_ID, H, W } from './constants'
import type { AppState } from './controller'

const OVERLAY_CHARS_PER_LINE = 36

export function askText(state: AppState): string {
	switch (state.askPhase) {
		case 'recording':
			return centerLine('Listening...')
		case 'thinking':
			return centerLine('Thinking...')
		case 'answer':
			return sanitize(state.askAnswer ?? '')
		case 'error':
			return `Error: ${sanitize(state.askError ?? 'unknown')}`
		default:
			return centerLine('Ask about this document')
	}
}

export function askContainer(text: string): TextContainerProperty {
	return new TextContainerProperty({
		xPosition: 0,
		yPosition: 0,
		width: W,
		height: Math.floor(H / 2),
		borderWidth: 1,
		borderColor: 5,
		borderRadius: 12,
		paddingLength: 6,
		containerID: ASK_TEXT_ID,
		containerName: 'ask',
		isEventCapture: 1,
		content: text,
	})
}

function centerLine(text: string): string {
	const pad = Math.max(0, Math.floor((OVERLAY_CHARS_PER_LINE - text.length) / 2))
	return `${' '.repeat(pad)}${text}`
}
