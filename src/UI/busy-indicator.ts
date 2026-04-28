import { TextContainerProperty } from '@evenrealities/even_hub_sdk'
import {
	BUSY_ID,
	BUSY_X,
	BUSY_Y,
	BUSY_W,
	BUSY_H,
} from './constants'

// Top-right in-flight indicator. Rendered above every screen when an LLM or
// ingest operation is in flight. `isEventCapture: 0` so it never intercepts
// scrolls or taps — events still route to the screen's own capturing
// container (which must remain LAST in the page container list).
//
// Per provider, the glyph animates on a 400 ms tick:
//   local      → "."   ".."  "..."
//   openrouter → "*"   "**"  "***"
//
// Provider knowledge travels from the routing decision in client.ts
// (Phase 4) down to main.ts, which calls `app.setBusy(provider)` around the
// async work and `app.clearBusy()` when it settles.

export type BusyProvider = 'local' | 'openrouter'

export interface BusyState {
	provider: BusyProvider
	tick: number // 0 | 1 | 2, advances on each interval fire
}

export function glyphFor(state: BusyState): string {
	const base = state.provider === 'local' ? '.' : '*'
	return base.repeat(1 + (state.tick % 3))
}

export function busyIndicator(glyph: string): TextContainerProperty {
	return new TextContainerProperty({
		xPosition: BUSY_X,
		yPosition: BUSY_Y,
		width: BUSY_W,
		height: BUSY_H,
		borderWidth: 0,
		borderColor: 0,
		borderRadius: 0,
		paddingLength: 0,
		containerID: BUSY_ID,
		containerName: 'busy',
		isEventCapture: 0,
		content: glyph,
	})
}

