import type { Item, QA } from './types'
import { getItem, removeItem as removeStoredKey, setItem } from './persistence'

const ITEMS_KEY = 'universal-reader:items'
const RECENT_KEY = 'universal-reader:recent-id'
const DEMO_PURGE_KEY = 'nutshell:demo-purged'
const WELCOME_DISMISSED_KEY = 'nutshell:welcome-dismissed'
const RECENT_WINDOW_MS = 60_000

const LEGACY_DEMO_IDS = new Set(['item-climate', 'item-memo'])

const DUMMY_ITEMS: Item[] = [
  {
    id: 'item-welcome',
    title: 'Welcome to Nutshell',
    type: 'long',
    createdAt: Date.now(),
    sections: [
      {
        heading: 'What this is',
        content:
          'Nutshell turns anything you capture into a readable HUD view on your G2 glasses. The phone does the heavy lifting and the glasses just display. Delete this note any time you like and it will not come back.',
      },
      {
        heading: 'Capture: URLs',
        content:
          'Paste a link into the URL box on the phone and tap Go. Nutshell fetches the page through Jina Reader, strips the clutter, and sends a clean summary with chapters to the glasses.',
      },
      {
        heading: 'Capture: files and images',
        content:
          'Pick a .txt, .md, .pdf, or an image and tap Summarize. Text files and PDFs are summarized into chapters. Images are read via OCR so you can snap a page of a book or a slide and get a readable version on your glasses.',
      },
      {
        heading: 'Capture: raw Markdown upload',
        content:
          'For .md files you can also tap Upload instead of Summarize. That skips the LLM and sends the file to the glasses verbatim. Headings that start with # become chapters and nested headings are indented under the top level so you can see the structure.',
      },
      {
        heading: 'Reading on the glasses',
        content:
          'The home screen is a scrollable list of your notes newest first. Scroll to highlight and tap to open. The overview splits the screen with a chapter list on the left and a preview on the right. Tap a chapter to enter the reading view. In reading view scrolling pages the full text and double tap returns to the overview.',
      },
      {
        heading: 'Ask: voice questions',
        content:
          'While reading a note you can ask a voice question about it. The Ask view is a half-screen bordered overlay that drops in at the top of the reading page. The reading text stays visible in the bottom half behind it. Hold for at least a second, then single tap to send, or double tap to dismiss. The answer replaces Listening in the same overlay so you never lose your place.',
      },
      {
        heading: 'QA Bank: every answer is saved',
        content:
          'Every successful question is saved on the current note forever and shown in a half-screen list at the bottom of the reading page. A pending entry is written the moment you send so dismissing mid-flight still records the question. The answer and a short rewritten title fill in automatically when the model finishes.',
      },
      {
        heading: 'Errors are ephemeral',
        content:
          'If the model is unreachable, your API key is wrong, or your utterance was too short, the QA Bank will show a short ERROR entry telling you what went wrong. These entries are not kept forever. The next time you open Nutshell, all error entries and any Ask that was still in flight when you closed the app are dropped. Pending answers are rare and not important enough to revive, so they are cleared on restart too.',
      },
      {
        heading: 'Head gestures: look up and look down',
        content:
          'While reading you can look up to open Ask hands free and look down to open the QA Bank for the current note. Both are off by default. Turn them on in Settings and run the one time Calibrate flow so the detector learns which axis is pitch on your head. Gestures only fire while you are reading so they never interrupt other screens.',
      },
      {
        heading: 'Pull to refresh',
        content:
          'When you are on the first item of the home list a scroll-up gesture on the temple refreshes the list. New notes coming in from the phone also appear live without a reload.',
      },
      {
        heading: 'Notes management',
        content:
          'Every note you save persists across app restarts, including your OpenRouter API key and your saved QA Bank entries. On the phone you can export a single note to Markdown, export all notes at once, or delete individual notes.',
      },
      {
        heading: 'Settings and API key',
        content:
          'Open the Settings tab on the phone to paste your OpenRouter API key, toggle head gestures, and run gesture calibration. A live Glasses Status panel shows the bridge state, current screen, current note, current chapter, and the last API call. There is also a debug console for troubleshooting.',
      },
    ],
  },
]

function sortByActive(items: Item[]): Item[] {
  return [...items].sort((a, b) => {
    const aKey = a.lastActiveAt ?? a.createdAt
    const bKey = b.lastActiveAt ?? b.createdAt
    if (bKey !== aKey) return bKey - aKey
    return b.createdAt - a.createdAt
  })
}

function purgeLegacyDemos(items: Item[]): Item[] {
  if (getItem(DEMO_PURGE_KEY)) return items
  const filtered = items.filter((it) => !LEGACY_DEMO_IDS.has(it.id))
  if (filtered.length !== items.length) {
    setItem(ITEMS_KEY, JSON.stringify(filtered))
  }
  setItem(DEMO_PURGE_KEY, '1')
  return filtered
}

function purgeEphemeralQAs(items: Item[]): Item[] {
  let changed = false
  const next = items.map((it) => {
    const qas = it.qas
    if (!qas || qas.length === 0) return it
    const kept = qas.filter((q) => q.status !== 'pending' && !q.transient)
    if (kept.length === qas.length) return it
    changed = true
    return { ...it, qas: kept }
  })
  if (changed) setItem(ITEMS_KEY, JSON.stringify(next))
  return next
}

// If the user has dismissed the welcome note but bridge persistence
// resurrects it (e.g. async write didn't flush before the app closed),
// strip it on next load. The dismissed flag is the source of truth.
function purgeDismissedWelcome(items: Item[]): Item[] {
  if (!isWelcomeDismissed()) return items
  const next = items.filter((it) => it.id !== 'item-welcome')
  if (next.length !== items.length) setItem(ITEMS_KEY, JSON.stringify(next))
  return next
}

// Exposed so notes-sync can skip the welcome note in serverOnly diffs.
// Server keeps welcome as a tracked file (auto-restored on every push)
// but a user who deleted it locally shouldn't be re-prompted to sync
// every time the phone reconnects.
export function isWelcomeDismissed(): boolean {
  return getItem(WELCOME_DISMISSED_KEY) === '1'
}

function refreshWelcomeContent(items: Item[]): Item[] {
  const welcomeSeed = DUMMY_ITEMS.find((it) => it.id === 'item-welcome')
  if (!welcomeSeed) return items
  const idx = items.findIndex((it) => it.id === 'item-welcome')
  if (idx < 0) return items
  const current = items[idx]
  const sameSections =
    current.sections.length === welcomeSeed.sections.length &&
    current.sections.every(
      (s, i) =>
        s.heading === welcomeSeed.sections[i].heading &&
        s.content === welcomeSeed.sections[i].content,
    )
  if (sameSections) return items
  const next = [...items]
  next[idx] = {
    ...current,
    title: welcomeSeed.title,
    sections: welcomeSeed.sections,
  }
  setItem(ITEMS_KEY, JSON.stringify(next))
  return next
}

export function loadItems(): Item[] {
  const raw = getItem(ITEMS_KEY)
  const welcomeDismissed = getItem(WELCOME_DISMISSED_KEY) === '1'

  // Once the user has dismissed the welcome note, never re-seed it -- even
  // if storage gets wiped (Even Hub repackaging clears the WebView origin).
  const seed = welcomeDismissed ? [] : DUMMY_ITEMS

  if (!raw) {
    setItem(ITEMS_KEY, JSON.stringify(seed))
    setItem(DEMO_PURGE_KEY, '1')
    return sortByActive(seed)
  }
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed))
      return sortByActive(
        refreshWelcomeContent(
          purgeDismissedWelcome(purgeEphemeralQAs(purgeLegacyDemos(parsed))),
        ),
      )
  } catch {}
  setItem(ITEMS_KEY, JSON.stringify(seed))
  setItem(DEMO_PURGE_KEY, '1')
  return sortByActive(seed)
}

function saveItems(items: Item[]) {
  setItem(ITEMS_KEY, JSON.stringify(items))
}

// Mutation hooks. Wired by main.ts to call notes-sync helpers for
// server-backed persistence. Kept as a callback bag (not imported
// directly) so store.ts has no dependency on doc-session / notes-sync.
//
// `onItemUpserted` fires for any local mutation that changes an item
// (addItem, appendPendingQA, patchQA). The handler should fire-and-
// forget — store mutations stay synchronous.
interface StoreMutationHooks {
  onItemUpserted?: (item: Item) => void
}

let mutationHooks: StoreMutationHooks = {}

export function setStoreMutationHooks(hooks: StoreMutationHooks): void {
  mutationHooks = hooks
}

export function addItem(item: Item) {
  const items = loadItems()
  const stamped: Item = { ...item, lastActiveAt: Date.now() }
  items.unshift(stamped)
  saveItems(items)
  markRecent(stamped.id)
  mutationHooks.onItemUpserted?.(stamped)
}

export function removeItem(id: string): Item[] {
  const items = loadItems().filter((it) => it.id !== id)
  saveItems(items)
  if (id === 'item-welcome') setItem(WELCOME_DISMISSED_KEY, '1')
  return items
}

// User-driven reorder. The notes feed on the phone is drag-to-reorder
// (@dnd-kit/sortable in NotesView); the resulting order is the same
// order the glasses home list renders, so a phone reorder propagates
// to glasses on the next refreshItems push. Local-only — order doesn't
// sync to the server (see stretch-goals.md if multi-phone ever
// matters). Both indices are bounded to the items length; out-of-range
// args return the unchanged list.
//
// `loadItems()` re-sorts by `lastActiveAt` via `sortByActive` on every
// read, so a manual reorder must encode itself into those values or it
// gets clobbered the next time anything calls loadItems (ingest,
// markActive, server reconcile, …). Stamping a strictly-decreasing
// `lastActiveAt` onto the new array order makes the manual reorder
// durable while still letting subsequent markActive() per-item bubble
// individual notes to the top.
export function reorderItems(fromIdx: number, toIdx: number): Item[] {
  const items = loadItems()
  if (
    fromIdx < 0 ||
    fromIdx >= items.length ||
    toIdx < 0 ||
    toIdx >= items.length ||
    fromIdx === toIdx
  ) {
    return items
  }
  const reordered = [...items]
  const [moved] = reordered.splice(fromIdx, 1)
  reordered.splice(toIdx, 0, moved)
  const now = Date.now()
  const stamped = reordered.map((it, idx) => ({ ...it, lastActiveAt: now - idx }))
  saveItems(stamped)
  return stamped
}

export function markActive(id: string): Item[] {
  const items = loadItems()
  const idx = items.findIndex((it) => it.id === id)
  if (idx < 0) return items
  items[idx] = { ...items[idx], lastActiveAt: Date.now() }
  const sorted = sortByActive(items)
  saveItems(sorted)
  return sorted
}

function markRecent(id: string) {
  setItem(RECENT_KEY, JSON.stringify({ id, t: Date.now() }))
}

export function consumeRecent(): string | null {
  const raw = getItem(RECENT_KEY)
  if (!raw) return null
  removeStoredKey(RECENT_KEY)
  try {
    const { id, t } = JSON.parse(raw)
    if (typeof id === 'string' && Date.now() - t < RECENT_WINDOW_MS) return id
  } catch {}
  return null
}

export function appendPendingQA(itemId: string, questionId: string): QA | null {
  const items = loadItems()
  const idx = items.findIndex((it) => it.id === itemId)
  if (idx < 0) return null
  const qa: QA = {
    id: questionId,
    title: 'Thinking...',
    question: '',
    answer: '',
    status: 'pending',
    createdAt: Date.now(),
  }
  const existing = items[idx].qas ?? []
  items[idx] = { ...items[idx], qas: [qa, ...existing] }
  saveItems(items)
  mutationHooks.onItemUpserted?.(items[idx])
  return qa
}

export function patchQA(
  itemId: string,
  qaId: string,
  patch: Partial<QA>,
): QA | null {
  const items = loadItems()
  const idx = items.findIndex((it) => it.id === itemId)
  if (idx < 0) return null
  const qas = items[idx].qas ?? []
  const qIdx = qas.findIndex((q) => q.id === qaId)
  if (qIdx < 0) return null
  const next: QA = { ...qas[qIdx], ...patch, id: qas[qIdx].id }
  const nextQas = [...qas]
  nextQas[qIdx] = next
  items[idx] = { ...items[idx], qas: nextQas }
  saveItems(items)
  mutationHooks.onItemUpserted?.(items[idx])
  return next
}

