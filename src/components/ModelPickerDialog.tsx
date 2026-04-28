import { useEffect, useMemo, useState } from 'react'
import { Dialog, Input } from 'even-toolkit/web'
import { IcStatusCheckmark } from 'even-toolkit/web/icons/svg-icons'
import {
	fetchOpenRouterModels,
	type OpenRouterModelEntry,
} from '../client/client'

// Live model picker. Fetches OpenRouter's full /models catalog (~300+
// entries) on open, filters client-side as the user types, taps a row
// to commit. Cached at module scope so reopening within the same popup
// session doesn't refetch — refetched after a full app reload.

interface Props {
	apiKey: string
	current: string
	onClose: () => void
	onPick: (model: string) => void
}

let cached: OpenRouterModelEntry[] | null = null

export function ModelPickerDialog({ apiKey, current, onClose, onPick }: Props) {
	const [models, setModels] = useState<OpenRouterModelEntry[] | null>(cached)
	const [error, setError] = useState<string | null>(null)
	const [query, setQuery] = useState('')

	useEffect(() => {
		if (cached) return
		let cancelled = false
		void fetchOpenRouterModels(apiKey).then(
			(list) => {
				if (cancelled) return
				cached = list
				setModels(list)
			},
			(err) => {
				if (cancelled) return
				setError(err instanceof Error ? err.message : String(err))
			},
		)
		return () => {
			cancelled = true
		}
	}, [apiKey])

	const filtered = useMemo(() => {
		if (!models) return []
		const q = query.trim().toLowerCase()
		if (!q) return models
		return models.filter(
			(m) =>
				m.id.toLowerCase().includes(q) ||
				(m.name?.toLowerCase().includes(q) ?? false),
		)
	}, [models, query])

	return (
		<Dialog
			open
			onClose={onClose}
			title="Choose a model"
			actions={[{ label: 'Cancel', onClick: onClose }]}
		>
			<div className="flex flex-col gap-2 mt-2 min-h-[300px]">
				<Input
					type="text"
					placeholder="Search models…"
					value={query}
					onChange={(e) => setQuery(e.target.value)}
					autoFocus
				/>
				{error && (
					<div className="text-[13px] text-negative tracking-[-0.13px]">
						Couldn't load models: {error}
					</div>
				)}
				{!models && !error && (
					<div className="text-[13px] text-text-dim italic">Loading…</div>
				)}
				{models && filtered.length === 0 && (
					<div className="text-[13px] text-text-dim italic">
						No matches for "{query}"
					</div>
				)}
				{filtered.length > 0 && (
					<div className="flex flex-col max-h-[400px] overflow-auto -mx-1">
						{filtered.map((m) => {
							const active = m.id === current
							return (
								<button
									key={m.id}
									type="button"
									onClick={() => onPick(m.id)}
									className={`flex items-center justify-between gap-2 px-3 py-2 rounded-[6px] text-left hover:bg-surface-light transition-colors ${active ? 'bg-surface-light' : ''}`}
								>
									<div className="min-w-0 flex-1">
										<div className="text-[14px] tracking-[-0.14px] text-text truncate font-mono">
											{m.id}
										</div>
										{m.name && m.name !== m.id && (
											<div className="text-[12px] text-text-dim truncate">
												{m.name}
											</div>
										)}
									</div>
									{active && (
										<IcStatusCheckmark
											width={16}
											height={16}
											className="text-positive shrink-0"
										/>
									)}
								</button>
							)
						})}
					</div>
				)}
			</div>
		</Dialog>
	)
}
