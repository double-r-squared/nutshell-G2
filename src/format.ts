const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const WEEK = 7 * DAY

export function formatRelative(ms: number, now: number = Date.now()): string {
  const diff = Math.max(0, now - ms)
  if (diff < MIN) return 'just now'
  if (diff < HOUR) return `${Math.floor(diff / MIN)} min ago`
  if (diff < DAY) return `${Math.floor(diff / HOUR)} hr ago`
  if (diff < WEEK) return `${Math.floor(diff / DAY)} d ago`
  return `${Math.floor(diff / WEEK)} w ago`
}
