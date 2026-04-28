export const W = 576
export const H = 288

export const HOME_LIST_ID = 1
export const HOME_TITLE_ID = 5
export const OVW_NAV_ID = 2
export const OVW_PREVIEW_ID = 3
export const READ_TEXT_ID = 4
export const ASK_TEXT_ID = 6
export const ASK_ANSWER_BYTES = 900
export const QA_LIST_ID = 7
export const QA_DETAIL_ID = 8
export const QA_LIST_LABEL_MAX = 32
export const QA_DETAIL_BYTES = 999

export const ITEM_NAME_MAX = 62
// Topic-list heading limits — tightened from 12/11 because the proportional
// font let wide-character titles (W/M/K/B) overflow the column and wrap
// on inactive rows. 10 keeps both active ("> ") and inactive ("  ") rows
// reliably truncated with the trailing "..." trunc() appends.
export const OVW_NAV_HEADING_MAX = 10
export const OVW_NAV_ACTIVE_HEADING_MAX = 10
// Defaults for the user-tunable layout values now live in
// `src/client/glasses-layout.ts`: topic split (was OVW_SPLIT = 144),
// preview chars (260), preview lines (10). The Layout settings card
// reads/writes those via the persisted getters.
export const OVW_GAP = 4
export const OVERVIEW_WINDOW_SIZE = 8
export const READING_CHARS = 2000
export const STARTUP_TEXT_BYTES = 999
export const STARTUP_READING_BYTES = 999
export const READING_PAGE_BYTES = 999

export const ASK_MIN_RECORDING_MS = 1000

export const HOME_TITLE_H = 40

export const MODE_MENU_LIST_ID = 9
export const REMOTE_LIST_ID = 10
export const DOC_HOME_LIST_ID = 11
export const REMOTE_LABEL_MAX = 50
export const DOC_HOME_LABEL_MAX = 48

// Top-right in-flight indicator. Small text container, non-capturing, shown
// during async LLM / ingest operations. Glyph varies per provider — see
// `busy-indicator.ts`.
//
// BUSY_H = 40 (not the snug 20 it was originally) because the SDK treats
// any container shorter than the natural line height as scrollable and
// rendering breaks. 40 px gives one comfortable line with margin.
export const BUSY_ID = 12
export const BUSY_W = 56
export const BUSY_H = 40
export const BUSY_X = W - BUSY_W - 4 // 4 px margin from the right edge
export const BUSY_Y = 4
export const BUSY_TICK_MS = 400
