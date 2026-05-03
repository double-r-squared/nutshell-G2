import { useCallback, useEffect, useState } from 'react'
import { Card, Input } from 'even-toolkit/web'
import { IcFeatStocks, IcEditRestore } from 'even-toolkit/web/icons/svg-icons'
import { getClaudeUsage, type ClaudeUsage } from '../client/claude-code'
import { getOpenRouterCredits, type OpenRouterCredits } from '../client/openrouter-credits'
import {
	type ClaudePlanTier,
	getActivePlanLimits,
	getClaudePlanTier,
	getCustomSessionLimit,
	getCustomWeekLimit,
	setClaudePlanTier,
	setCustomSessionLimit,
	setCustomWeekLimit,
} from '../client/usage-settings'

// Refresh cadence — auto-poll every 30 s while the page is open. Manual
// refresh button is also wired for the "I just hit a limit, did the
// number update yet?" case.
const POLL_MS = 30_000

const ANTHROPIC_ORANGE = '#D97757'
const OPENROUTER_BLUE = '#4D6BFE'

export function UsageView() {
	const [usage, setUsage] = useState<ClaudeUsage | null>(null)
	const [credits, setCredits] = useState<OpenRouterCredits | null>(null)
	const [loading, setLoading] = useState(true)
	const [tier, setTierState] = useState<ClaudePlanTier>(() => getClaudePlanTier())

	const refresh = useCallback(async () => {
		setLoading(true)
		const [u, c] = await Promise.all([getClaudeUsage(), getOpenRouterCredits()])
		setUsage(u)
		setCredits(c)
		setLoading(false)
	}, [])

	useEffect(() => {
		void refresh()
		const t = window.setInterval(() => void refresh(), POLL_MS)
		return () => window.clearInterval(t)
	}, [refresh])

	const limits = getActivePlanLimits()
	const sessionPct = usage ? Math.min(100, (usage.session.messages / limits.sessionMsgs) * 100) : 0
	const weekPct = usage ? Math.min(100, (usage.week.messages / limits.weekMsgs) * 100) : 0
	// OpenRouter "balance" bar fills as you spend — pct used relative
	// to total credits added. Mirrors the Claude bars (more filled =
	// less remaining) so the page reads consistently.
	const orPct = credits && credits.totalCredits > 0
		? Math.min(100, (credits.totalUsage / credits.totalCredits) * 100)
		: 0

	return (
		<div className="flex flex-col gap-4 p-4">
			<div className="flex items-center gap-2">
				<IcFeatStocks width={22} height={22} className="text-text-dim" />
				<h1 className="text-default-title text-text">Usage</h1>
				<div className="flex-1" />
				<button
					type="button"
					onClick={() => void refresh()}
					aria-label="Refresh"
					title="Refresh usage"
					className="size-8 inline-flex items-center justify-center rounded-[6px] hover:bg-surface-light transition-colors text-text-dim"
				>
					<IcEditRestore width={16} height={16} className={loading ? 'animate-spin' : ''} />
				</button>
			</div>

			<Card>
				<div className="flex flex-col gap-4">
					<UsageBar
						label="Claude · session"
						sublabel={
							usage
								? `5-hour rolling window · resets ${formatRelative(usage.sessionStart + 5 * 60 * 60 * 1000)}`
								: ''
						}
						countLabel={
							usage
								? `${usage.session.messages} / ${limits.sessionMsgs} msgs`
								: ''
						}
						pct={sessionPct}
						color={ANTHROPIC_ORANGE}
						loading={loading && !usage}
					/>
					<UsageBar
						label="Claude · week"
						sublabel={
							usage
								? `7-day rolling window · resets ${formatRelative(usage.weekStart + 7 * 24 * 60 * 60 * 1000)}`
								: ''
						}
						countLabel={
							usage
								? `${usage.week.messages} / ${limits.weekMsgs} msgs`
								: ''
						}
						pct={weekPct}
						color={ANTHROPIC_ORANGE}
						loading={loading && !usage}
					/>
					<UsageBar
						label="OpenRouter"
						sublabel={
							credits
								? `${formatUsd(credits.remaining)} remaining of ${formatUsd(credits.totalCredits)}`
								: 'No OpenRouter key — set one in Settings'
						}
						countLabel={
							credits ? `${formatUsd(credits.totalUsage)} / ${formatUsd(credits.totalCredits)}` : '—'
						}
						pct={orPct}
						color={OPENROUTER_BLUE}
						loading={loading && !credits}
						unavailable={!credits}
					/>
				</div>
			</Card>

			<PlanTierCard
				tier={tier}
				onTierChange={(t) => {
					setTierState(t)
					setClaudePlanTier(t)
				}}
			/>
		</div>
	)
}

function UsageBar({
	label,
	sublabel,
	countLabel,
	pct,
	color,
	loading,
	unavailable,
}: {
	label: string
	sublabel: string
	countLabel: string
	pct: number
	color: string
	loading: boolean
	unavailable?: boolean
}) {
	return (
		<div className="flex flex-col gap-1.5">
			<div className="flex items-baseline justify-between gap-2">
				<span className="text-default-title text-text">{label}</span>
				<span className="text-[12px] tabular-nums text-text-dim">
					{unavailable ? '—' : countLabel}
				</span>
			</div>
			<div
				className="h-2 w-full rounded-full overflow-hidden"
				style={{ background: 'var(--color-surface-lighter)' }}
				role="progressbar"
				aria-valuenow={Math.round(pct)}
				aria-valuemin={0}
				aria-valuemax={100}
			>
				<div
					className="h-full rounded-full transition-all duration-500 ease-out"
					style={{
						width: `${pct}%`,
						background: color,
						opacity: loading || unavailable ? 0.35 : 1,
					}}
				/>
			</div>
			{sublabel && (
				<span className="text-[11px] text-text-muted">{sublabel}</span>
			)}
		</div>
	)
}

function PlanTierCard({
	tier,
	onTierChange,
}: {
	tier: ClaudePlanTier
	onTierChange: (t: ClaudePlanTier) => void
}) {
	const [sessionLimit, setSessionLimitState] = useState<number>(() => getCustomSessionLimit())
	const [weekLimit, setWeekLimitState] = useState<number>(() => getCustomWeekLimit())
	const onSession = (raw: string) => {
		const n = Number.parseFloat(raw)
		if (!Number.isFinite(n) || n <= 0) return
		setSessionLimitState(n)
		setCustomSessionLimit(n)
	}
	const onWeek = (raw: string) => {
		const n = Number.parseFloat(raw)
		if (!Number.isFinite(n) || n <= 0) return
		setWeekLimitState(n)
		setCustomWeekLimit(n)
	}
	return (
		<Card>
			<div className="flex flex-col gap-3">
				<div className="flex items-center justify-between gap-2">
					<span className="text-default-title text-text">Claude plan</span>
					<span className="text-[11px] text-text-muted">
						Used to compute % of bar
					</span>
				</div>
				<div className="grid grid-cols-2 gap-1.5">
					<TierButton id="pro" label="Pro" hint="45 / 5h · 300 / wk" current={tier} onPick={onTierChange} />
					<TierButton id="max5" label="Max 5×" hint="225 / 5h · 1500 / wk" current={tier} onPick={onTierChange} />
					<TierButton id="max20" label="Max 20×" hint="900 / 5h · 6000 / wk" current={tier} onPick={onTierChange} />
					<TierButton id="custom" label="Custom" hint="Set your own" current={tier} onPick={onTierChange} />
				</div>
				{tier === 'custom' && (
					<div className="flex flex-col gap-2 pt-1">
						<LabeledInput
							label="Session cap (messages, 5h window)"
							value={sessionLimit}
							onChange={onSession}
						/>
						<LabeledInput
							label="Weekly cap (messages)"
							value={weekLimit}
							onChange={onWeek}
						/>
					</div>
				)}
				<div className="text-[11px] text-text-muted italic">
					Anthropic publishes plan limits in messages-per-window, not
					dollars. Switch to Custom if your tier isn't listed here.
				</div>
			</div>
		</Card>
	)
}

function TierButton({
	id,
	label,
	hint,
	current,
	onPick,
}: {
	id: ClaudePlanTier
	label: string
	hint: string
	current: ClaudePlanTier
	onPick: (t: ClaudePlanTier) => void
}) {
	const selected = id === current
	return (
		<button
			type="button"
			onClick={() => onPick(id)}
			className={`text-left p-2 rounded-[6px] border transition-colors ${
				selected
					? 'border-accent bg-surface-light'
					: 'border-border hover:bg-surface-light'
			}`}
		>
			<div className="text-[13px] font-medium text-text">{label}</div>
			<div className="text-[11px] text-text-dim tabular-nums">{hint}</div>
		</button>
	)
}

function LabeledInput({
	label,
	value,
	onChange,
}: {
	label: string
	value: number
	onChange: (raw: string) => void
}) {
	return (
		<label className="flex flex-col gap-1">
			<span className="text-[12px] text-text-dim">{label}</span>
			<Input
				type="number"
				min={1}
				step={1}
				defaultValue={value}
				onBlur={(e) => onChange(e.currentTarget.value)}
			/>
		</label>
	)
}

function formatUsd(n: number): string {
	if (n >= 1000) return `$${(n / 1000).toFixed(1)}k`
	if (n >= 100) return `$${n.toFixed(0)}`
	if (n >= 10) return `$${n.toFixed(1)}`
	return `$${n.toFixed(2)}`
}

function formatRelative(targetMs: number): string {
	const diff = targetMs - Date.now()
	if (diff <= 0) return 'now'
	const minutes = Math.round(diff / 60_000)
	if (minutes < 60) return `in ${minutes}m`
	const hours = Math.round(minutes / 60)
	if (hours < 24) return `in ${hours}h`
	const days = Math.round(hours / 24)
	return `in ${days}d`
}
