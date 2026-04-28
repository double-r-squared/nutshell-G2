import { generateItem, type ChatMessage, type GenerateItemOptions, type Mode, type OpenRouterPlugin } from '../client/client'
import { addItem } from '../store'
import type { Item } from '../types'
import { pickTextMode } from './mode'

const MAX_TEXT_CHARS = 60_000
const MAX_BINARY_BYTES = 20 * 1024 * 1024

type Kind = 'text' | 'image' | 'pdf'

export async function ingestFile(
  file: File,
  options?: GenerateItemOptions,
): Promise<Item> {
  const name = file.name || 'untitled'
  const kind = detectKind(file, name)
  if (!kind) throw new Error(`Unsupported file type: ${file.type || name}`)

  let messages: ChatMessage[]
  let plugins: OpenRouterPlugin[] | undefined
  let mode: Mode = 'long'

  if (kind === 'text') {
    const text = (await file.text()).trim()
    if (!text) throw new Error('File is empty')
    mode = pickTextMode(text)
    const truncated = text.length > MAX_TEXT_CHARS ? text.slice(0, MAX_TEXT_CHARS) : text
    messages = [
      {
        role: 'user',
        content: `Structure the following document titled "${name}" into sections with original text:\n\n${truncated}`,
      },
    ]
  } else if (kind === 'image') {
    if (file.size > MAX_BINARY_BYTES) throw new Error('Image is larger than 20 MB')
    const dataUrl = await readAsDataUrl(file)
    messages = [
      {
        role: 'user',
        content: [
          { type: 'text', text: `Summarize the content visible in this image titled "${name}".` },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ]
  } else {
    if (file.size > MAX_BINARY_BYTES) throw new Error('PDF is larger than 20 MB')
    const dataUrl = await readAsDataUrl(file)
    messages = [
      {
        role: 'user',
        content: [
          { type: 'text', text: `Summarize the following PDF titled "${name}".` },
          { type: 'file', file: { filename: name, file_data: dataUrl } },
        ],
      },
    ]
  }

  // PDF parse fallback: OpenRouter's `pdf-text` engine extracts only
  // the text layer, so scanned / image-only PDFs (lecture scans, photo-
  // captured pages) fail with a 400 "Failed to parse" error. Retry once
  // with the OCR engine before giving up. OCR costs ~10x more but is
  // the right answer for those PDFs; users without OCR-needing PDFs
  // never hit this path.
  let item: Item
  if (kind === 'pdf') {
    try {
      item = await generateItem({
        mode,
        messages,
        plugins: [{ id: 'file-parser', pdf: { engine: 'pdf-text' } }],
        options,
      })
    } catch (err) {
      if (!isPdfParseFailure(err)) throw err
      options?.onStatus?.('PDF text extraction failed — retrying with OCR…')
      item = await generateItem({
        mode,
        messages,
        plugins: [{ id: 'file-parser', pdf: { engine: 'mistral-ocr' } }],
        options,
      })
    }
  } else {
    item = await generateItem({ mode, messages, plugins, options })
  }
  addItem(item)
  return item
}

function isPdfParseFailure(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  return /failed to parse/i.test(err.message)
}

function detectKind(file: File, name: string): Kind | null {
  const type = file.type.toLowerCase()
  const lower = name.toLowerCase()
  if (
    type === 'text/plain' ||
    type === 'text/markdown' ||
    type === 'text/x-markdown' ||
    lower.endsWith('.txt') ||
    lower.endsWith('.md')
  ) return 'text'
  if (type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(lower)) return 'image'
  if (type === 'application/pdf' || lower.endsWith('.pdf')) return 'pdf'
  return null
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result
      if (typeof result !== 'string') reject(new Error('Could not read file'))
      else resolve(result)
    }
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'))
    reader.readAsDataURL(file)
  })
}
