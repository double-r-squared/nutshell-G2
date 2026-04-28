import shortFormPrompt from './prompts/short-form.txt?raw'
import longFormPrompt from './prompts/long-form.txt?raw'
import type { Item, ItemType, Section } from '../types'
import { getItem, removeItem, setItem } from '../persistence'
import { LlmSchemaError, MissingApiKeyError, OpenRouterHttpError } from './errors'
import { pushOpenRouterError } from '../state/openrouter-errors'
import {
  getLocalRetryCount,
  hasOpenRouterKey,
  retryLocalLlm,
  routeChatCompletion,
  type RouteOptions,
} from './server-llm'
import type { BusyProvider } from '../UI/busy-indicator'

const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions'
const OPENROUTER_BASE = 'https://openrouter.ai/api/v1'
const DEFAULT_MODEL = 'openai/gpt-4o'
const API_KEY_STORAGE = 'universal-reader:openrouter-key'
const MODEL_STORAGE = 'nutshell:openrouter-model'

export type Mode = 'short' | 'long'

type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'file'; file: { filename: string; file_data: string } }

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string | ContentPart[]
}

export interface OpenRouterPlugin {
  id: string
  pdf?: { engine: 'pdf-text' | 'mistral-ocr' | 'native' }
}

export function getApiKey(): string | null {
  return getItem(API_KEY_STORAGE)
}

export function setApiKey(key: string): void {
  const trimmed = key.trim()
  if (trimmed) setItem(API_KEY_STORAGE, trimmed)
  else removeItem(API_KEY_STORAGE)
}

// Selected OpenRouter model, persisted across sessions. Default falls
// back to DEFAULT_MODEL ('openai/gpt-4o') so existing installs keep
// working before the user opens the picker for the first time. Only
// affects the main summarization path; ASK_MODEL / TITLE_MODEL in
// ask.ts are intentionally hardcoded (audio-input + cheap-titles
// are special-purpose and shouldn't be swappable from the UI).
export const DEFAULT_OPENROUTER_MODEL = DEFAULT_MODEL

export function getOpenRouterModel(): string {
  return getItem(MODEL_STORAGE) || DEFAULT_MODEL
}

// Returns true when the user has not explicitly chosen a model yet —
// we're showing them the hardcoded default. Used by the settings card
// to flag "default" next to the model name so they know they can change
// it without breaking anything.
export function isOpenRouterModelDefault(): boolean {
  return getItem(MODEL_STORAGE) == null
}

export function setOpenRouterModel(model: string): void {
  const trimmed = model.trim()
  if (trimmed) setItem(MODEL_STORAGE, trimmed)
  else removeItem(MODEL_STORAGE)
}

// ── OpenRouter probe helpers (settings card) ─────────────────────────────────

export interface UsageSummary {
  total_credits?: number
  total_usage?: number
}

// Hits /api/v1/credits to read the user's spend + balance. Cheap call;
// the OpenRouter docs flag it as un-rate-limited. Errors bubble — the
// settings card decides whether to surface "unavailable."
export async function fetchOpenRouterUsage(apiKey: string): Promise<UsageSummary> {
  const res = await fetch(`${OPENROUTER_BASE}/credits`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new OpenRouterHttpError(res.status, detail || res.statusText)
  }
  const body = (await res.json()) as { data?: UsageSummary }
  return body.data ?? {}
}

export interface OpenRouterModelEntry {
  id: string
  name?: string
  pricing?: { prompt?: string; completion?: string }
  context_length?: number
}

// Returns OpenRouter's full model catalog. ~300+ entries; the picker
// dialog filters client-side. Cached briefly inside the dialog to
// avoid a refetch on every keystroke; this helper just does the call.
export async function fetchOpenRouterModels(apiKey: string): Promise<OpenRouterModelEntry[]> {
  const res = await fetch(`${OPENROUTER_BASE}/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${apiKey}` },
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new OpenRouterHttpError(res.status, detail || res.statusText)
  }
  const body = (await res.json()) as { data?: OpenRouterModelEntry[] }
  return body.data ?? []
}

export interface ModelRate {
  /** USD per token for prompt (input) tokens. */
  promptPerToken: number
  /** USD per token for completion (output) tokens. */
  completionPerToken: number
}

// Look up the saved model's pricing in the catalog. Returns null when
// the catalog call fails or the model isn't found (deleted? renamed?).
// Re-uses /models rather than introducing a per-model endpoint — the
// catalog is cacheable by the browser and the picker dialog already
// hits it.
export async function fetchModelPricing(apiKey: string, modelId: string): Promise<ModelRate | null> {
  if (!apiKey || !modelId) return null
  const models = await fetchOpenRouterModels(apiKey)
  const entry = models.find((m) => m.id === modelId)
  if (!entry?.pricing) return null
  const prompt = Number.parseFloat(entry.pricing.prompt ?? '')
  const completion = Number.parseFloat(entry.pricing.completion ?? '')
  if (!Number.isFinite(prompt) || !Number.isFinite(completion)) return null
  return { promptPerToken: prompt, completionPerToken: completion }
}

export interface GenerateItemOptions {
  /** Caller is notified which provider the call actually went to, as soon
   *  as the routing decision is made (pre-call). Used to drive the glasses
   *  in-flight indicator glyph. */
  onProviderSelected?: (provider: BusyProvider) => void
  /** Caller receives short status strings during retry/fallback paths so
   *  the phone webview can update its ingest-status text in real time. */
  onStatus?: (msg: string) => void
  /** Set by the URL-event handler when the browser extension flagged a URL
   *  as "prefer local." Upgrades routing to hard-prefer-local for this
   *  single call; still respects the toggle-OFF override. */
  preferLocalLlm?: boolean
}

export async function generateItem(args: {
  mode: Mode
  messages: ChatMessage[]
  plugins?: OpenRouterPlugin[]
  options?: GenerateItemOptions
}): Promise<Item> {
  const body: Record<string, unknown> = {
    model: getOpenRouterModel(),
    response_format: { type: 'json_object' as const },
    messages: [
      { role: 'system' as const, content: loadPrompt(args.mode) },
      ...args.messages,
    ],
  }
  if (args.plugins && args.plugins.length > 0) body.plugins = args.plugins

  const routeOpts: RouteOptions = {
    preferLocalLlm: args.options?.preferLocalLlm,
    onProviderSelected: args.options?.onProviderSelected,
  }

  const route = await routeChatCompletion(
    body,
    () => callOpenRouter(body),
    routeOpts,
  )

  let item = extractItem(route.body, args.mode)

  // Schema-fail recovery. Only ever taken when the response was structurally
  // bad — happens most often with small local models. Two recovery paths
  // depending on whether OpenRouter is available as a fallback:
  //
  //   provider was 'local' AND OpenRouter key set →
  //     soft fall back to OpenRouter (one shot, no retry — OR is reliable)
  //
  //   provider was 'local' AND no OpenRouter key →
  //     local is the only option, so retry it up to N times with a short
  //     pause between attempts. Surfaces "retrying (n/N)…" via onStatus.
  //
  //   provider was 'openrouter' AND failed validation →
  //     just throw. OR is the documented end of the line.
  // Track the most recent raw model output so we can attach it to a
  // LlmSchemaError if every attempt fails. Lets the phone UI show the
  // actual bytes the LLM returned in a debug popup.
  let lastBadContent: string | undefined = rawContentOf(route.body)
  if (!item && route.provider === 'local') {
    if (hasOpenRouterKey()) {
      args.options?.onStatus?.('Local LLM returned malformed output, falling back to OpenRouter…')
      args.options?.onProviderSelected?.('openrouter')
      const orBody = await callOpenRouter(body)
      lastBadContent = rawContentOf(orBody) ?? lastBadContent
      item = extractItem(orBody, args.mode)
    } else {
      const maxRetries = getLocalRetryCount()
      if (maxRetries > 0) {
        const retried = await retryLocalLlm(body, {
          validate: (b) => extractItem(b, args.mode) !== null,
          maxRetries,
          onAttempt: (n, total) =>
            args.options?.onStatus?.(`Local LLM returned malformed output, retrying (${n}/${total})…`),
        })
        if (retried.valid) item = extractItem(retried.valid, args.mode)
        else if (retried.lastTried) lastBadContent = rawContentOf(retried.lastTried) ?? lastBadContent
      }
      if (!item) {
        // Total attempts = first call + retry attempts.
        throw new LlmSchemaError(
          `Local LLM failed schema validation after ${maxRetries + 1} attempts`,
          { attempts: maxRetries + 1, output: lastBadContent },
        )
      }
    }
  }

  if (!item) {
    throw new LlmSchemaError('LLM output failed schema validation', {
      output: lastBadContent,
    })
  }
  return stampItem(item)
}

function rawContentOf(payload: unknown): string | undefined {
  const content = (
    payload as { choices?: Array<{ message?: { content?: unknown } }> } | undefined
  )?.choices?.[0]?.message?.content
  return typeof content === 'string' ? content : undefined
}

async function callOpenRouter(body: Record<string, unknown>): Promise<unknown> {
  const apiKey = getApiKey()
  if (!apiKey) throw new MissingApiKeyError()

  let res: Response
  try {
    res = await fetch(OPENROUTER_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': location.origin,
        'X-Title': 'Nutshell',
      },
      body: JSON.stringify(body),
    })
  } catch (err) {
    // Network error (DNS, offline, TLS). Push to the visible error log
    // so the user can see "what's been failing recently?" in Settings
    // without having to open the dev console.
    pushOpenRouterError(err)
    throw err
  }

  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    const httpErr = new OpenRouterHttpError(res.status, detail || res.statusText)
    pushOpenRouterError(httpErr)
    throw httpErr
  }
  return res.json()
}

function extractItem(payload: unknown, mode: Mode): Omit<Item, 'id' | 'createdAt'> | null {
  const content: unknown =
    (payload as { choices?: Array<{ message?: { content?: unknown } }> } | undefined)?.choices?.[0]
      ?.message?.content
  if (typeof content !== 'string') return null
  let parsed: unknown
  try {
    parsed = parseJsonPayload(content)
  } catch {
    return null
  }
  return validateItem(parsed, mode)
}

function loadPrompt(mode: Mode): string {
  return mode === 'short' ? shortFormPrompt : longFormPrompt
}

function parseJsonPayload(raw: string): unknown {
  const trimmed = raw.trim()
  try {
    return JSON.parse(trimmed)
  } catch {
    const first = trimmed.indexOf('{')
    const last = trimmed.lastIndexOf('}')
    if (first >= 0 && last > first) {
      try {
        return JSON.parse(trimmed.slice(first, last + 1))
      } catch {}
    }
    throw new LlmSchemaError('LLM output was not valid JSON')
  }
}

function validateItem(raw: unknown, mode: Mode): Omit<Item, 'id' | 'createdAt'> | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>

  const type = obj.type
  if (type !== 'short' && type !== 'long') return null
  if (type !== mode) return null

  const title = obj.title
  if (typeof title !== 'string' || !title.trim()) return null

  const sections = obj.sections
  if (!Array.isArray(sections) || sections.length === 0) return null
  if (mode === 'short' && sections.length !== 1) return null
  if (mode === 'long' && sections.length > 20) return null

  const cleanSections: Section[] = []
  for (const s of sections) {
    if (!s || typeof s !== 'object') return null
    const sec = s as Record<string, unknown>
    if (typeof sec.heading !== 'string' || !sec.heading.trim()) return null
    if (typeof sec.content !== 'string' || !sec.content.trim()) return null
    cleanSections.push({ heading: sec.heading.trim(), content: sec.content.trim() })
  }

  if (cleanSections[0].heading.toLowerCase() !== 'summary') return null
  cleanSections[0] = { ...cleanSections[0], heading: 'Summary' }

  return {
    type: type as ItemType,
    title: title.trim(),
    sections: cleanSections,
  }
}

// Stamp a partial Item with the canonical id format `item-<ms>-<random6>`.
// The id format is load-bearing: nutshell-server's `lib/notes.js:isValidId`
// rejects anything outside `[A-Za-z0-9._-]{1,128}`, so the on-disk note
// filename matches the id. The Jina-fallback path in `from-link.ts` also
// goes through here so its notes persist correctly.
export function stampItem(partial: Omit<Item, 'id' | 'createdAt'>): Item {
  const now = Date.now()
  return {
    id: `item-${now}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: now,
    ...partial,
  }
}
