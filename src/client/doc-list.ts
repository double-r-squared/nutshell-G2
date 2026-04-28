import type { FileEntry } from '../types'

export type DocListEntry =
	| { kind: 'file'; file: FileEntry }
	| {
			kind: 'folder'
			folderId: string
			label: string
			fileCount: number
			latestModified: number
	  }

// Build the ordered list shown in doc-home. Layout is decided automatically
// per the heuristic:
//
//   • All entries live in folders (no root-level files) → "folders-only":
//     show one row per folder, click to enter the scoped doc-home for its
//     files. No inline file listing — keeps the root view scannable when a
//     project organizes everything by directory.
//
//   • Otherwise (mix of folder files + root files, or no folders at all) →
//     "indented": folder rows followed by their files indented two spaces,
//     then root files at the bottom. Same as flat when there are no
//     folders.
//
// `forceFlat=true` is used inside a scoped folder view (we already know
// the folder; just list the files).
export function buildDocList(files: FileEntry[], forceFlat = false): DocListEntry[] {
	if (forceFlat) {
		return [...files]
			.sort((a, b) => b.modifiedAt - a.modifiedAt)
			.map((file) => ({ kind: 'file' as const, file }))
	}

	const folderFiles = files.filter((f) => f.folder !== '')
	const rootFiles = files.filter((f) => f.folder === '')

	// No folders → flat list of root files.
	if (folderFiles.length === 0) {
		return [...rootFiles]
			.sort((a, b) => b.modifiedAt - a.modifiedAt)
			.map((file) => ({ kind: 'file' as const, file }))
	}

	// Group folder files by their first-segment folder.
	const groupMap = new Map<string, FileEntry[]>()
	for (const file of folderFiles) {
		const bucket = groupMap.get(file.folder) ?? []
		bucket.push(file)
		groupMap.set(file.folder, bucket)
	}

	const groups: Array<{ folderId: string; files: FileEntry[]; latestModified: number }> = []
	for (const [folderId, fFiles] of groupMap) {
		const latestModified = Math.max(...fFiles.map((f) => f.modifiedAt))
		fFiles.sort((a, b) => b.modifiedAt - a.modifiedAt)
		groups.push({ folderId, files: fFiles, latestModified })
	}
	groups.sort((a, b) => b.latestModified - a.latestModified)

	const result: DocListEntry[] = []

	// Heuristic: folders-only mode when every file lives inside a folder.
	// We surface only the folder rows; clicking one drills into the scoped
	// view (which uses forceFlat to render just that folder's files).
	const foldersOnly = rootFiles.length === 0

	for (const group of groups) {
		result.push({
			kind: 'folder',
			folderId: group.folderId,
			label: folderLabel(group.folderId),
			fileCount: group.files.length,
			latestModified: group.latestModified,
		})
		if (!foldersOnly) {
			for (const file of group.files) {
				result.push({ kind: 'file', file })
			}
		}
	}

	rootFiles.sort((a, b) => b.modifiedAt - a.modifiedAt)
	for (const file of rootFiles) {
		result.push({ kind: 'file', file })
	}

	return result
}

// "getting-started" → "Getting Started"
export function folderLabel(folderId: string): string {
	return folderId
		.replace(/[-_]/g, ' ')
		.replace(/\b\w/g, (c) => c.toUpperCase())
}
