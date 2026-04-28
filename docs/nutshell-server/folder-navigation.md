# Nutshell Server — Folder Navigation

How files from nested directories are ordered and rendered on the glasses
doc-home screen. As of `even` 0.11.1 layout is automatic — no toggle, no
setting. The decision is made per-project from the file set itself.

See `architecture.md` in this directory for the overall system design.

---

## The problem

A docs directory with subdirectories produces a flat file list from
`POST /files`. Without any grouping, `getting-started/overview.md`,
`guides/display.md`, and `overview.md` all appear at the same level,
ordered only by `modifiedAt`. For shallow trees this is fine; for larger
trees it becomes hard to navigate because related files are scattered.

Earlier versions had a "Group files by folder" toggle that, when on,
showed folder rows AND their files indented inline at the same time.
That mixed two layouts in one view and produced redundancy — a folder's
file count was already shown in the row label, and the indented files
beneath it were the same files you'd see when entering the folder. The
toggle has been removed in favour of the heuristic below.

---

## The heuristic (`buildDocList` in `doc-list.ts`)

```
files split into {folderFiles, rootFiles} by whether `folder` is non-empty.

if no folderFiles:
    → "flat" — sort rootFiles by modifiedAt desc, return as kind:'file' rows.

else if no rootFiles:
    → "folders-only" — return one kind:'folder' row per folder, ordered by
      latestModified within the group, descending. NO inline files. Click a
      row to drill into the scoped doc-home for that folder.

else (mix of folder and root files):
    → "indented" — for each folder group (hottest first), emit a kind:'folder'
      row followed by its files indented two spaces. Then root files at the
      bottom in a block.
```

Inside a scoped folder view, the controller passes `forceFlat = true`
to `buildDocList`, which skips the heuristic and just lists the folder's
files sorted by `modifiedAt`.

---

## Why the heuristic

The user's mental model:

- Project organized purely by directories (e.g. an Even SDK docs mirror
  with `getting-started/`, `guides/`, `reference/` and *no* loose top-level
  files): folders-only is the right entry point. The root view is a
  three-row directory listing; click in to read.
- Project with some loose top-level notes alongside organized
  subdirectories (a typical messy real-world docs folder): both kinds
  matter at the root. Show folders + their files inline, then the loose
  ones.
- Project with no folders at all: flat list, exactly like the local-notes
  home screen.

Removing the toggle means one fewer setting and one fewer way to confuse
oneself. The heuristic produces the right layout in all three cases, and
the decision flips automatically as the file set evolves.

---

## Folder identity

Each file's `folder` field is the first path segment of its `id`:

| File id | Folder |
|---------|--------|
| `getting-started/overview.md` | `getting-started` |
| `getting-started/advanced/deep.md` | `getting-started` |
| `guides/display.md` | `guides` |
| `overview.md` | *(root — empty string)* |

All files under any depth of `getting-started/` belong to the same group.
The server exposes the raw field; the client does this derivation inside
`doc-list.ts`.

---

## `DocListEntry` type

```ts
type DocListEntry =
  | { kind: 'file'; file: FileEntry }
  | {
      kind: 'folder'
      folderId: string         // e.g. "getting-started"
      label: string            // display label e.g. "Getting Started"
      fileCount: number
      latestModified: number
    }
```

`label` is derived from `folderId` by replacing hyphens and underscores
with spaces and applying title case (`getting-started` → `Getting
Started`). The controller stores `docListItems: DocListEntry[]` in
`AppState` so the list index from a scroll/click event resolves directly
without re-computing the order.

---

## Glasses list rendering (`doc-home-view.ts`)

`docHomeLabels(entries: DocListEntry[]): string[]` builds the
`ListContainerProperty` row labels:

| Entry kind | Label |
|-----------|-------|
| `folder` | `"📁 Getting Started  (3)"` |
| `file` (when sibling folders exist) | `"  overview"` (two-space indent) |
| `file` (otherwise) | `"overview"` (no indent) |

The leading `📁` glyph is rendered only on folder rows. **Important:** the
emoji must NOT pass through `sanitize()` — that helper strips anything
outside printable ASCII + box-drawing. Build the row label with `sanitize()`
applied to the dynamic *label* only, then concatenate the emoji prefix.
The home-list `📡 <name>` rows use the same trick.

---

## Navigation

### Clicking a folder row

The controller checks the `DocListEntry` at the tapped index:
- `kind === 'file'` → push `overview` for that item.
- `kind === 'folder'` → push a new `doc-home` scoped to `folderId`.

The scoped `doc-home` shows only the files whose `folder` matches
`folderId`, sorted by `modifiedAt` descending (no further sub-grouping
within a folder for now).

`AppState.docFolderId` tracks which folder is active (`undefined` = root
view).

### Double-tap from a folder's doc-home

Returns to the root doc-home (clears `docFolderId`). Double-tap from root
doc-home returns to home, as per the main navigation map in
`architecture.md`.

### Content fetch in folder context

Clicking a file from within a folder's doc-home triggers the same
`onDocItemOpened` → `fetchFileContent` → `syncDocItem` path as in the
mixed/flat layout. The `docFolderId` context is only used for navigation;
it does not change the fetch logic.

---

## Future work

- **Directory tree depth**: currently one level only (`folder` = first
  path segment). A future enhancement could support configurable depth or
  a full recursive tree view with multiple levels of nesting.
- **Custom folder labels**: allow a `_folder.md` or `.title` file inside a
  directory to override the auto-generated label.
- **Folder pinning / favourites**: a folder could be pinned to always
  appear first regardless of recency.
- **Sort options**: currently always by `modifiedAt`. Future options:
  alphabetical, manual order via a `_order.txt` file.
