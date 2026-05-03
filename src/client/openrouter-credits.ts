// OpenRouter balance lookup for the Usage page's third progress bar.
// Hits OpenRouter's `/api/v1/credits` directly with the user's saved
// API key — same key the existing client.ts uses for chat / summary
// calls. No server hop because the phone already has the key in
// localStorage and the call is auth'd directly to OpenRouter.

import { getItem } from '../persistence'

const OPENROUTER_KEY = 'universal-reader:openrouter-key'

export interface OpenRouterCredits {
	totalCredits: number
	totalUsage: number
	remaining: number
}

export async function getOpenRouterCredits(): Promise<OpenRouterCredits | null> {
	const apiKey = getItem(OPENROUTER_KEY)
	if (!apiKey || !apiKey.trim()) return null
	try {
		const res = await fetch('https://openrouter.ai/api/v1/credits', {
			headers: { Authorization: `Bearer ${apiKey.trim()}` },
		})
		if (!res.ok) return null
		const body = (await res.json()) as { data?: { total_credits?: number; total_usage?: number } }
		const total = Number(body?.data?.total_credits) || 0
		const used = Number(body?.data?.total_usage) || 0
		return {
			totalCredits: total,
			totalUsage: used,
			remaining: Math.max(0, total - used),
		}
	} catch {
		return null
	}
}
