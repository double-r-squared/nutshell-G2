// Model → provider → brand color mapping. Used to color-code session
// cards (left-edge stripe), the chat history's selected-turn flag, and
// any future surfaces that benefit from "what model is this" at a
// glance. Color-only — we deliberately don't ship logo SVGs because
// most provider marks are trademarked and the maintenance burden of
// keeping them current scales worse than coloring.
//
// Adding a provider: extend PROVIDER_PATTERNS with a regex, give it a
// hex color, that's it. Falls back to neutral text-dim when nothing
// matches (covers unrecognised local models, custom fine-tunes, etc.)

export type ProviderKey =
	| 'anthropic'
	| 'openai'
	| 'meta'
	| 'google'
	| 'deepseek'
	| 'qwen'
	| 'mistral'
	| 'unknown'

export interface ProviderInfo {
	key: ProviderKey
	label: string
	// Brand color used for left-edge stripes and accent flags. Picked to
	// stay readable on both the dark surface (#161310) and light surface
	// the toolkit ships. When in doubt, lean saturated — pastels wash
	// out against the surfaces.
	color: string
}

const PROVIDERS: Record<ProviderKey, ProviderInfo> = {
	anthropic: { key: 'anthropic', label: 'Anthropic', color: '#D97757' },
	openai:    { key: 'openai',    label: 'OpenAI',    color: '#10A37F' },
	meta:      { key: 'meta',      label: 'Meta',      color: '#0668E1' },
	google:    { key: 'google',    label: 'Google',    color: '#4285F4' },
	deepseek:  { key: 'deepseek',  label: 'DeepSeek',  color: '#4D6BFE' },
	qwen:      { key: 'qwen',      label: 'Qwen',      color: '#615CED' },
	mistral:   { key: 'mistral',   label: 'Mistral',   color: '#FFB800' },
	unknown:   { key: 'unknown',   label: '',          color: '#8a7f72' },
}

// Order matters — first match wins. Patterns are case-insensitive
// against the model id (e.g. 'gpt-4o-mini', 'llama3.2:3b',
// 'openai/gpt-4o', 'claude-sonnet-4-6').
const PROVIDER_PATTERNS: Array<[RegExp, ProviderKey]> = [
	[/^claude/i, 'anthropic'],
	[/^anthropic\//i, 'anthropic'],
	[/^gpt|^o1-|^o3-|^chatgpt/i, 'openai'],
	[/^openai\//i, 'openai'],
	[/^llama|^codellama/i, 'meta'],
	[/^meta-llama\//i, 'meta'],
	[/^gemini|^gemma/i, 'google'],
	[/^google\//i, 'google'],
	[/^deepseek/i, 'deepseek'],
	[/^qwen|^qwq/i, 'qwen'],
	[/^mistral|^mixtral|^codestral/i, 'mistral'],
	[/^mistralai\//i, 'mistral'],
]

export function providerFor(modelId: string | undefined | null): ProviderInfo {
	if (!modelId) return PROVIDERS.unknown
	// OpenRouter model ids are vendor-prefixed ('anthropic/claude-...');
	// strip the prefix when no rule matched the prefixed form so
	// 'anthropic/claude-3.5-haiku' falls back to 'claude-3.5-haiku' and
	// hits the bare 'claude' rule.
	for (const [pat, key] of PROVIDER_PATTERNS) {
		if (pat.test(modelId)) return PROVIDERS[key]
	}
	const slash = modelId.indexOf('/')
	if (slash > 0) {
		const tail = modelId.slice(slash + 1)
		for (const [pat, key] of PROVIDER_PATTERNS) {
			if (pat.test(tail)) return PROVIDERS[key]
		}
	}
	return PROVIDERS.unknown
}

// Hex → rgba helper for the muted left-stripe variants ("active session
// stripe is full color, inactive ones are 50% alpha"). Trades small
// runtime cost for not having to hand-write paired hex/rgba constants
// for every provider.
export function withAlpha(hex: string, alpha: number): string {
	const m = /^#([0-9a-f]{6})$/i.exec(hex)
	if (!m) return hex
	const r = parseInt(m[1].slice(0, 2), 16)
	const g = parseInt(m[1].slice(2, 4), 16)
	const b = parseInt(m[1].slice(4, 6), 16)
	return `rgba(${r}, ${g}, ${b}, ${alpha})`
}
