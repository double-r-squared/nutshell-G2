export function sanitize(s: string): string {
	return s
		.replace(/`/g, "'")
		.replace(/[\u2018\u2019\u02BC]/g, "'")
		.replace(/[\u201C\u201D\u00AB\u00BB]/g, '"')
		.replace(/[\u2013\u2014\u2015]/g, '-')
		.replace(/\u2026/g, '...')
		.replace(/[\u2022\u2023\u25E6\u2043]/g, '-')
		.replace(/[^\x20-\x7E\n\u2500-\u257F]/g, '')
}

export function trunc(s: string, n: number): string {
	if (!s) return ''
	return s.length <= n ? s : s.slice(0, Math.max(0, n - 3)) + '...'
}

// Hard line cap on top of a char cap. Keeps at most `maxLines` newline-
// separated lines and at most `maxChars` characters total. Used on the
// long-view preview pane where paragraph-break-heavy content otherwise
// overflows the fixed-height container and forces a scroll. Trailing
// ellipsis when either cap actually trims content.
export function truncLines(s: string, maxLines: number, maxChars: number): string {
	if (!s) return ''
	const charBound = s.length <= maxChars ? s : s.slice(0, Math.max(0, maxChars))
	const lines = charBound.split('\n')
	const trimmedByChars = charBound.length < s.length
	const trimmedByLines = lines.length > maxLines
	if (!trimmedByChars && !trimmedByLines) return s
	const kept = lines.slice(0, maxLines).join('\n')
	return kept.replace(/[.\s]+$/, '') + '...'
}

export function truncBytes(s: string, maxBytes: number): string {
	if (!s) return ''
	const enc = new TextEncoder()
	if (enc.encode(s).length <= maxBytes) return s
	let lo = 0
	let hi = s.length
	let best = '…'
	while (lo <= hi) {
		const mid = Math.floor((lo + hi) / 2)
		const candidate = `${s.slice(0, mid)}…`
		if (enc.encode(candidate).length <= maxBytes) {
			best = candidate
			lo = mid + 1
		} else {
			hi = mid - 1
		}
	}
	return best
}

export function byteLength(s: string): number {
	return new TextEncoder().encode(s).length
}

export function sliceWithinBytes(s: string, maxBytes: number): string {
	if (!s || maxBytes <= 0) return ''
	const enc = new TextEncoder()
	if (enc.encode(s).length <= maxBytes) return s
	let lo = 0
	let hi = s.length
	let best = ''
	while (lo <= hi) {
		const mid = Math.floor((lo + hi) / 2)
		const candidate = s.slice(0, mid)
		if (enc.encode(candidate).length <= maxBytes) {
			best = candidate
			lo = mid + 1
		} else {
			hi = mid - 1
		}
	}
	return best
}
