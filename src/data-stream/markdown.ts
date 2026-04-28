import type { Item, Section } from '../types'

// See docs/nested-titles.md for the rationale behind indent-by-spaces.
const INDENT_WIDTH = 2
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/

interface RawHeading {
	level: number
	text: string
	lineIndex: number
}

export function parseMarkdownSections(
	raw: string,
	fallbackTitle: string,
): Omit<Item, 'id' | 'createdAt'> {
	const lines = raw.split(/\r?\n/)
	const headings: RawHeading[] = []
	for (let i = 0; i < lines.length; i += 1) {
		const m = lines[i].match(HEADING_RE)
		if (m) headings.push({ level: m[1].length, text: m[2].trim(), lineIndex: i })
	}

	if (headings.length === 0) {
		const content = raw.trim()
		const sections: Section[] = [
			{ heading: 'Content', content: content || '(empty document)' },
		]
		return { title: fallbackTitle, type: 'long', sections }
	}

	const baseLevel = headings.reduce(
		(min, h) => (h.level < min ? h.level : min),
		headings[0].level,
	)

	const sections: Section[] = []
	for (let h = 0; h < headings.length; h += 1) {
		const current = headings[h]
		const next = headings[h + 1]
		const bodyStart = current.lineIndex + 1
		const bodyEnd = next ? next.lineIndex : lines.length
		const body = lines.slice(bodyStart, bodyEnd).join('\n').trim()
		const indent = ' '.repeat((current.level - baseLevel) * INDENT_WIDTH)
		sections.push({
			heading: `${indent}${current.text}`,
			content: body || '(empty section)',
		})
	}

	const firstH1 = headings.find((h) => h.level === baseLevel)
	const title = firstH1?.text || fallbackTitle

	return { title, type: 'long', sections }
}
