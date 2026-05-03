type LogLevel = 'log' | 'info' | 'warn' | 'error' | 'debug'

interface LogEntry {
  level: LogLevel
  message: string
  timestamp: string
}

const MAX_ENTRIES = 200

let installed = false

export function installDebugConsole(
  output: HTMLElement,
  clearButton?: HTMLButtonElement | null,
  copyButton?: HTMLButtonElement | null,
) {
  if (installed) return
  installed = true

  const detailsEl = output.closest<HTMLDetailsElement>('details')
  const summaryText = detailsEl?.querySelector<HTMLElement>('.debug-summary-text') ?? null

  const entries: LogEntry[] = []
  renderEntries(entries, output, summaryText)

  clearButton?.addEventListener('click', (e) => {
    e.stopPropagation()
    entries.length = 0
    renderEntries(entries, output, summaryText)
  })

  // Copy button — serializes the current entries to plain text and
  // pushes onto the clipboard so the user can paste into a bug
  // report or chat. Same format the rendered rows use so what they
  // see matches what they paste. Briefly flips the button label to
  // confirm; reverts after 1.4 s.
  if (copyButton) {
    const originalLabel = copyButton.textContent ?? 'Copy'
    let revertTimer: number | null = null
    copyButton.addEventListener('click', async (e) => {
      e.stopPropagation()
      const text = entries.length === 0
        ? '(empty)'
        : entries
          .map((entry) => `${entry.timestamp} ${entry.level.padEnd(5)} ${entry.message}`)
          .join('\n')
      let ok = false
      try {
        await navigator.clipboard.writeText(text)
        ok = true
      } catch {
        // Older webviews may not have the async clipboard API. Fall
        // back to a hidden textarea + execCommand. Skipped on
        // anything that doesn't have document.execCommand either.
        try {
          const ta = document.createElement('textarea')
          ta.value = text
          ta.style.position = 'fixed'
          ta.style.opacity = '0'
          document.body.append(ta)
          ta.select()
          ok = document.execCommand('copy')
          ta.remove()
        } catch {
          ok = false
        }
      }
      copyButton.textContent = ok ? 'Copied' : 'Copy failed'
      if (revertTimer != null) window.clearTimeout(revertTimer)
      revertTimer = window.setTimeout(() => {
        copyButton.textContent = originalLabel
        revertTimer = null
      }, 1400)
    })
  }

  const original = {
    log: console.log.bind(console),
    info: console.info.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
    debug: console.debug.bind(console),
  }

  const methods: LogLevel[] = ['log', 'info', 'warn', 'error', 'debug']
  for (const level of methods) {
    const passthrough = original[level]
    console[level] = ((...args: unknown[]) => {
      pushEntry(entries, output, summaryText, detailsEl, level, args)
      passthrough(...args)
    }) as Console[typeof level]
  }

  window.addEventListener('error', (event) => {
    const detail = event.error ?? event.message
    pushEntry(entries, output, summaryText, detailsEl, 'error', ['Uncaught error', detail])
  })

  window.addEventListener('unhandledrejection', (event) => {
    pushEntry(entries, output, summaryText, detailsEl, 'error', ['Unhandled rejection', event.reason])
  })
}

function pushEntry(
  entries: LogEntry[],
  output: HTMLElement,
  summaryText: HTMLElement | null,
  detailsEl: HTMLDetailsElement | null,
  level: LogLevel,
  args: unknown[],
) {
  entries.push({
    level,
    message: args.map(formatValue).join(' '),
    timestamp: new Date().toLocaleTimeString([], {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }),
  })
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES)
  renderEntries(entries, output, summaryText)
  if (level === 'error' && detailsEl) detailsEl.open = true
}

function renderEntries(
  entries: LogEntry[],
  output: HTMLElement,
  summaryText: HTMLElement | null,
) {
  output.replaceChildren()

  if (summaryText) {
    if (entries.length === 0) {
      summaryText.textContent = 'Connection log'
    } else {
      const errCount = entries.filter((e) => e.level === 'error').length
      const suffix = errCount > 0 ? ` · ${errCount} error${errCount !== 1 ? 's' : ''}` : ''
      summaryText.textContent = `Connection log · ${entries.length}${suffix}`
    }
  }

  if (!entries.length) {
    const empty = document.createElement('div')
    empty.className = 'debug-empty'
    empty.textContent = 'No events yet. Connect a Nutshell server to see logs here.'
    output.append(empty)
    return
  }

  for (const entry of entries) {
    const row = document.createElement('div')
    row.className = `debug-entry debug-${entry.level}`

    const time = document.createElement('span')
    time.className = 'debug-time'
    time.textContent = entry.timestamp

    const level = document.createElement('span')
    level.className = 'debug-level'
    level.textContent = entry.level

    const message = document.createElement('span')
    message.className = 'debug-message'
    message.textContent = entry.message

    row.append(time, level, message)
    output.append(row)
  }

  output.scrollTop = output.scrollHeight
}

function formatValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (value instanceof Error) return value.stack || `${value.name}: ${value.message}`
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'function') return `[Function ${value.name || 'anonymous'}]`
  if (typeof value === 'object') return stringify(value)
  return String(value)
}

function stringify(value: object): string {
  const seen = new WeakSet<object>()
  try {
    return JSON.stringify(
      value,
      (_key, next: unknown) => {
        if (next instanceof Error) {
          return { name: next.name, message: next.message, stack: next.stack }
        }
        if (typeof next === 'bigint') return `${next}n`
        if (typeof next === 'object' && next !== null) {
          if (seen.has(next)) return '[Circular]'
          seen.add(next)
        }
        return next
      },
      2,
    )
  } catch {
    return Object.prototype.toString.call(value)
  }
}
