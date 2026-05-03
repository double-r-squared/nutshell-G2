// Persisted user preferences for the Usage page. The plan tier maps
// to default 5-hour and 7-day MESSAGE caps that the page uses to turn
// the server's raw counts into a "% of plan" progress bar. Anthropic
// publishes subscription rate-limits in messages-per-window (not
// dollars), so message count is the right unit here. Custom mode lets
// the user dial their own caps in case their plan isn't one of the
// canned tiers, or Anthropic adjusts the published numbers.

import { getItem, setItem } from '../persistence'

export type ClaudePlanTier = 'pro' | 'max5' | 'max20' | 'custom'

export interface ClaudePlanLimits {
	sessionMsgs: number
	weekMsgs: number
}

// Defaults per Anthropic's public documentation (TokenMix, Shigjeta
// summaries; see also Anthropic's own help center). 5h numbers are
// the "~messages per 5-hour window" caps Anthropic states; week
// numbers approximate "max bursts × ~7 days" rounded to clean
// values, since Anthropic's true weekly cap is published in compute-
// hours (40-80 for Pro etc.) rather than messages.
const PLAN_DEFAULTS: Record<Exclude<ClaudePlanTier, 'custom'>, ClaudePlanLimits> = {
	pro: { sessionMsgs: 45, weekMsgs: 300 },
	max5: { sessionMsgs: 225, weekMsgs: 1500 },
	max20: { sessionMsgs: 900, weekMsgs: 6000 },
}

const PLAN_KEY = 'nutshell:usage:plan'
const SESSION_LIMIT_KEY = 'nutshell:usage:custom-session-msgs'
const WEEK_LIMIT_KEY = 'nutshell:usage:custom-week-msgs'

export const PLAN_TIER_DEFAULT: ClaudePlanTier = 'pro'

export function getClaudePlanTier(): ClaudePlanTier {
	const raw = getItem(PLAN_KEY)
	if (raw === 'pro' || raw === 'max5' || raw === 'max20' || raw === 'custom') {
		return raw
	}
	return PLAN_TIER_DEFAULT
}

export function setClaudePlanTier(tier: ClaudePlanTier): void {
	setItem(PLAN_KEY, tier)
}

// Custom caps — only consulted when tier === 'custom'. We store raw
// integers; the UI clamps to >= 1 on input.
export const CUSTOM_SESSION_DEFAULT = 225
export const CUSTOM_WEEK_DEFAULT = 1500

function readNumber(key: string, fallback: number): number {
	const raw = getItem(key)
	if (!raw) return fallback
	const n = Number.parseInt(raw, 10)
	if (!Number.isFinite(n) || n <= 0) return fallback
	return n
}

export function getCustomSessionLimit(): number {
	return readNumber(SESSION_LIMIT_KEY, CUSTOM_SESSION_DEFAULT)
}
export function setCustomSessionLimit(msgs: number): void {
	setItem(SESSION_LIMIT_KEY, String(Math.floor(msgs)))
}

export function getCustomWeekLimit(): number {
	return readNumber(WEEK_LIMIT_KEY, CUSTOM_WEEK_DEFAULT)
}
export function setCustomWeekLimit(msgs: number): void {
	setItem(WEEK_LIMIT_KEY, String(Math.floor(msgs)))
}

export function getActivePlanLimits(): ClaudePlanLimits {
	const tier = getClaudePlanTier()
	if (tier === 'custom') {
		return {
			sessionMsgs: getCustomSessionLimit(),
			weekMsgs: getCustomWeekLimit(),
		}
	}
	return PLAN_DEFAULTS[tier]
}

export function getPresetPlanLimits(tier: Exclude<ClaudePlanTier, 'custom'>): ClaudePlanLimits {
	return PLAN_DEFAULTS[tier]
}
