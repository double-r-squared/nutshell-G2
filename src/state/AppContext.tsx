import { createContext, useContext } from 'react'
import type { EvenAppBridge } from '@evenrealities/even_hub_sdk'
import type { GlassesApp } from '../UI/controller'
import type { HeadGesturesController } from '../UI/head-gestures'
import type { AppStore } from './store'

// Singletons created in main.tsx and threaded down to React. Components
// pull them via the hooks below rather than imports so we don't end up
// with circular module-level state.
export interface AppCtx {
	bridge: EvenAppBridge
	glassesApp: GlassesApp
	headGestures: HeadGesturesController
	store: AppStore
}

const Ctx = createContext<AppCtx | null>(null)

export const AppProvider = Ctx.Provider

export function useAppCtx(): AppCtx {
	const ctx = useContext(Ctx)
	if (!ctx) throw new Error('useAppCtx must be used inside <AppProvider>')
	return ctx
}
