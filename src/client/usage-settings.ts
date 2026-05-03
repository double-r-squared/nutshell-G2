// Persisted user preferences for the Usage page. The plan tier maps
// to default 5-hour and weekly USD budgets that the page uses to turn
// the server's raw spend into a "% of plan" progress bar. Custom mode
// lets the user dial their own budgets in case the defaults drift
// (Anthropic adjusts pricing / quotas) or they're on a plan we don't
// model directly.

import { getItem, setItem } from '../persistence'

export type ClaudePlanTier = 'pro' | 'max5' | 'max20' | 'custom'

export interface ClaudePlanLimits {
	sessionUsd: number
	weekUsd: number
}

// Rough defaults derived from public discussion of the Pro / Max plan
// caps; Anthropic doesn't publish exact dollar limits, only message
// counts. These numbers convert at typical Sonnet rates and are good
// enough for a relative-progress bar — users on a misclassified plan
// can switch to Custom and dial in their own.
const PLAN_DEFAULTS: Record<Exclude<ClaudePlanTier, 'custom'>, ClaudePlanLimits> = {
	pro: { sessionUsd: 5, weekUsd: 140 },
	max5: { sessionUsd: 25, weekUsd: 700 },
	max20: { sessionUsd: 100, weekUsd: 2800 },
}

const PLAN_KEY = 'nutshell:usage:plan'
const SESSION_LIMIT_KEY = 'nutshell:usage:custom-session-usd'
const WEEK_LIMIT_KEY = 'nutshell:usage:custom-week-usd'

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

// Custom budgets — only consulted when tier === 'custom'. We store
// raw numbers in dollars; persistence loses precision past a couple
// decimals but that's fine for budgets.
export const CUSTOM_SESSION_DEFAULT = 25
export const CUSTOM_WEEK_DEFAULT = 700

function readNumber(key: string, fallback: number): number {
	const raw = getItem(key)
	if (!raw) return fallback
	const n = Number.parseFloat(raw)
	if (!Number.isFinite(n) || n <= 0) return fallback
	return n
}

export function getCustomSessionLimit(): number {
	return readNumber(SESSION_LIMIT_KEY, CUSTOM_SESSION_DEFAULT)
}
export function setCustomSessionLimit(usd: number): void {
	setItem(SESSION_LIMIT_KEY, String(usd))
}

export function getCustomWeekLimit(): number {
	return readNumber(WEEK_LIMIT_KEY, CUSTOM_WEEK_DEFAULT)
}
export function setCustomWeekLimit(usd: number): void {
	setItem(WEEK_LIMIT_KEY, String(usd))
}

// Resolve the effective budget for the active tier. Custom mode reads
// the user's overrides; preset tiers read their hardcoded defaults.
export function getActivePlanLimits(): ClaudePlanLimits {
	const tier = getClaudePlanTier()
	if (tier === 'custom') {
		return {
			sessionUsd: getCustomSessionLimit(),
			weekUsd: getCustomWeekLimit(),
		}
	}
	return PLAN_DEFAULTS[tier]
}

export function getPresetPlanLimits(tier: Exclude<ClaudePlanTier, 'custom'>): ClaudePlanLimits {
	return PLAN_DEFAULTS[tier]
}
