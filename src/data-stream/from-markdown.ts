import { addItem } from '../store'
import type { Item } from '../types'
import { parseMarkdownSections } from './markdown'

const MAX_TEXT_CHARS = 200_000

export async function ingestMarkdownRaw(file: File): Promise<Item> {
	const name = file.name || 'untitled.md'
	if (!isMarkdown(file, name)) {
		throw new Error('Upload is only available for .md files')
	}
	const text = (await file.text()).trim()
	if (!text) throw new Error('File is empty')
	const truncated =
		text.length > MAX_TEXT_CHARS ? text.slice(0, MAX_TEXT_CHARS) : text
	const fallbackTitle = stripExtension(name)
	const partial = parseMarkdownSections(truncated, fallbackTitle)
	const now = Date.now()
	const item: Item = {
		id: `item-${now}-${Math.random().toString(36).slice(2, 8)}`,
		createdAt: now,
		...partial,
	}
	addItem(item)
	return item
}

export function isMarkdown(file: File, name: string): boolean {
	const type = (file.type || '').toLowerCase()
	if (type === 'text/markdown' || type === 'text/x-markdown') return true
	return /\.md$/i.test(name)
}

function stripExtension(name: string): string {
	const idx = name.lastIndexOf('.')
	return idx > 0 ? name.slice(0, idx) : name
}
