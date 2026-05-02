export const W = 576
export const H = 288

export const NOTES_LIST_ID = 1
export const NOTES_TITLE_ID = 5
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
// Defaults for the user-tunable layout values now live in
// `src/client/glasses-layout.ts`: topic split (was OVW_SPLIT = 144),
// preview chars (260), preview lines (10), and the per-row heading
// truncation cap is derived from the split via `navHeadingMaxFor()`
// (was OVW_NAV_HEADING_MAX = 10 at the historical default split).
export const OVW_GAP = 4
export const OVERVIEW_WINDOW_SIZE = 8
export const READING_CHARS = 2000
export const STARTUP_TEXT_BYTES = 999
export const STARTUP_READING_BYTES = 999
export const READING_PAGE_BYTES = 999

export const ASK_MIN_RECORDING_MS = 1000

// Generic title-bar height shared by every titled screen (notes,
// mode-menu, doc-home, remote-list, chat-sessions). Not specific to
// any one screen — kept at module scope as a layout constant.
export const TITLE_BAR_H = 40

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
export const MENU_TIME_ID = 13
// Chat surface — three-screen architecture (chat-list / chat-prompt /
// chat-expanded). Container IDs are scoped per-screen but kept in one
// numbering pool to avoid collisions when overlaying (e.g. busy
// indicator over a chat screen).
export const CHAT_NAV_ID = 14         // topic list (left) on chat-list
export const CHAT_PREVIEW_ID = 15     // preview (right) on chat-list
export const CHAT_STREAM_ID = 16      // selected-prompt body — chat-prompt + chat-expanded
export const CHAT_INPUT_ID = 17       // bordered input region — chat-prompt only
// Soft-hide overlay nav menu — single list with two items (chat,
// notes) under the time. Standard list-screen pattern (mirrors home,
// mode-menu, qa-bank) so the SDK manages scroll-to-select + tap-to-
// click and auto-bolds the highlighted row.
export const MENU_LIST_ID = 18
// Glasses-side chat-sessions picker — shown when "chat" is selected in
// the root menu and tapped. Phone-side sessions singleton drives the
// list contents.
export const CHAT_SESSIONS_ID = 21
export const CHAT_SESSIONS_TITLE_ID = 22
// 0/999 char counter on chat-prompt — top-right corner, visible only
// when the input has > 1 char typed. Updated via textContainerUpgrade
// on every keystroke echo so it doesn't trigger a page rebuild.
export const CHAT_COUNTER_ID = 23
export const CHAT_COUNTER_W = 96
export const CHAT_COUNTER_H = 40
// Hands-free Claude Code permission / choice screens. Pushed when a
// cc-permission-request / cc-choice-request arrives so the user can
// commit without picking up the phone. Title (top), list (rest);
// container names stay <16 chars to avoid the silent-rejection bug
// chat-sessions-title hit earlier.
export const CHAT_PERM_TITLE_ID = 24
export const CHAT_PERM_LIST_ID = 25
export const CHAT_CHOICE_TITLE_ID = 26
export const CHAT_CHOICE_LIST_ID = 27
export const BUSY_W = 56
export const BUSY_H = 40
export const BUSY_X = W - BUSY_W - 4 // 4 px margin from the right edge
export const BUSY_Y = 4
export const BUSY_TICK_MS = 400
