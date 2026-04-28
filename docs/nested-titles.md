# Nested Heading Flattening

## Why this exists

Markdown documents have hierarchical headings (`#`, `##`, `###`, …). The glasses overview nav is a flat single-column list — no tree widget, no expand/collapse, no indentation property. We want readers to *see* the hierarchy without a UI overhaul.

## Approach: indentation by leading spaces

Each heading becomes one entry in the overview nav list. Before inserting, we prepend `N * INDENT_WIDTH` spaces to the heading text, where `N` = the heading's depth relative to the *shallowest* heading in the document.

Constants:

- `INDENT_WIDTH = 2` — spaces per depth level. Easy to change later.
- `OVW_NAV_HEADING_MAX = 12` — existing per-entry character cap from `src/UI/constants.ts` (tuned for a quarter-width nav column). The indent counts against this, which is why we use 2 (not 4) per level.

### Algorithm

```text
scan lines for /^(#{1,6})\s+(.+?)\s*#*\s*$/m
levels  = [h.level for h in headings]
baseLevel = min(levels)                        // so top-most heading is always flush-left
for h in headings:
    h.heading = ' '.repeat((h.level - baseLevel) * INDENT_WIDTH) + h.text
```

The base is *per document*, not per global constant, so a doc whose shallowest heading is `##` still renders with `##` flush-left and `###` indented once. No wasted indent columns.

## Worked examples

### Example 1 — simple

```markdown
# Intro
...
## Background
...
# Conclusion
...
```

`baseLevel = 1`, so:

```text
Intro
  Background
Conclusion
```

### Example 2 — no H1

```markdown
## Setup
...
### Prereqs
...
### Install
...
## Usage
...
```

`baseLevel = 2` (no H1 exists), so:

```text
Setup
  Prereqs
  Install
Usage
```

H2 renders flush-left; no empty column wasted on the missing H1.

### Example 3 — deeply nested

```markdown
# A
## B
### C
#### D
```

`baseLevel = 1`, depths 0/1/2/3 → indents 0/2/4/6 chars:

```text
A
  B
    C
      D
```

## Known limits

- **Character cap eats visible text.** `OVW_NAV_HEADING_MAX = 12` includes the indent. At 3 levels deep, 4 characters are spent on indent, leaving ~8 for title before truncation. If the user consistently works with deep nesting, either raise the cap (requires widening the nav column from its current W/4) or reduce `INDENT_WIDTH` to 1.
- **The selection cursor (`>`-plus-space) in `overviewNavText` is prepended per row outside this module**, so indented entries still get the cursor at column 0; the indent stays visible in both the selected row (cursor + indent + heading) and the unselected row (two-space gutter + indent + heading).
- **Proportional font**: space glyphs render with a fixed (narrow) width. The indent is visually real but proportionally smaller than in a monospace preview. That's acceptable for hierarchy hinting; it isn't trying to be a strict indent ruler.
- **Only `#`-style ATX headings are parsed.** Setext headings (`===`, `---` underlines) are ignored. If a file relies on those, it'll fall into the "no headings found → single 'Content' section" fallback.

## How to revise later

- **Change indent amount**: `INDENT_WIDTH` constant in `src/data-stream/markdown.ts`.
- **Add a different indent glyph** (e.g. a middot or chevron followed by a space) instead of plain spaces: modify the `repeat` call that builds the prefix.
- **Skip certain levels entirely** (e.g. only show H1 and H2): filter the heading list before indentation.
- **Switch to a real tree UI**: would require the glasses list to support expandable rows — not currently possible via this SDK; revisit if the firmware ever exposes it.
