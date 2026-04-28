import {
	ListContainerProperty,
	ListItemContainerProperty,
	TextContainerProperty,
} from '@evenrealities/even_hub_sdk'
import type { Item, QA } from '../types'
import { sanitize, trunc } from './text-utils'
import {
	H,
	W,
	QA_LIST_ID,
	QA_DETAIL_ID,
	QA_LIST_LABEL_MAX,
} from './constants'

const EMPTY_LABEL = '(no questions yet)'

export function qaBankLabels(item: Item): string[] {
	const qas = item.qas ?? []
	if (qas.length === 0) return [EMPTY_LABEL]
	return qas.map((qa) => {
		const raw = qa.status === 'pending' && !qa.title ? 'Thinking...' : qa.title
		return trunc(sanitize(raw || 'Question'), QA_LIST_LABEL_MAX)
	})
}

export function qaBankList(item: Item): ListContainerProperty {
	const names = qaBankLabels(item)
	const half = Math.floor(H / 2)
	return new ListContainerProperty({
		xPosition: 0,
		yPosition: half,
		width: W,
		height: half,
		borderWidth: 1,
		borderColor: 5,
		borderRadius: 12,
		paddingLength: 4,
		containerID: QA_LIST_ID,
		containerName: 'qa-bank',
		isEventCapture: 1,
		itemContainer: new ListItemContainerProperty({
			itemCount: names.length,
			itemWidth: W - 8,
			isItemSelectBorderEn: 1,
			itemName: names,
		}),
	})
}

export function qaDetailText(qa: QA): string {
	const q = sanitize(qa.question || '').trim()
	const a = sanitize(qa.answer || '').trim()
	const questionLine = q || '(question transcript pending)'
	const body = qa.status === 'pending' ? (a || 'Thinking...') : (a || '(no answer)')
	return `Q: ${questionLine}\n\nA: ${body}`
}

export function qaDetailContainer(text: string): TextContainerProperty {
	return new TextContainerProperty({
		xPosition: 0,
		yPosition: 0,
		width: W,
		height: H,
		borderWidth: 0,
		borderColor: 5,
		borderRadius: 0,
		paddingLength: 6,
		containerID: QA_DETAIL_ID,
		containerName: 'qa-detail',
		isEventCapture: 1,
		content: text,
	})
}

export function findQa(item: Item, qaId: string | undefined): QA | null {
	if (!qaId) return null
	return (item.qas ?? []).find((qa) => qa.id === qaId) ?? null
}
