# Notes sync

How the phone keeps its notes in sync with the connected Nutshell server.
Solves the user's #1 complaint: "I lose all my notes every time the beta is
repackaged." The server is the source of truth; localStorage is a session
cache. The webview can be wiped without losing data.

Implementation: [`src/client/notes-sync.ts`](../src/client/notes-sync.ts)
plus mutation hooks in [`src/store.ts`](../src/store.ts) and the modal flow
in [`src/main.ts`](../src/main.ts).

---

## Architecture

```text
┌──────────────────────────┐         ┌─────────────────────────────┐
│ phone webview            │         │ nutshell-server             │
│  localStorage            │         │  notes/<id>.json (per file) │
│  ↑ session cache         │  HTTP   │  ↑ source of truth          │
│  ↓ writes                │ ──────► │  ↓ broadcasts WS events     │
│  store.ts mutation hooks │         │                             │
└──────────────────────────┘         └─────────────────────────────┘
```

Three flows:

1. **Boot / reconnect** → `reconcileWithServer(localItems)` force-pushes
   every local item, returns the IDs the server has but the phone doesn't.
   If non-empty, prompt the user.
2. **Mutation** (`addItem`, QA append/patch) →
   `setStoreMutationHooks` calls `persistNote(item)` in the background.
   No-op when no server connected; failures get caught by the next reconcile.
3. **Delete** (per-note Delete button) → phone-first. `removeItem(id)`
   removes the note locally, then a fire-and-forget `deleteNoteRemote(id)`
   asks the server to remove it. Deletions only ever originate from the
   phone. If the server is unreachable the local delete still applies;
   on the next reconcile the phone's set is re-pushed and any orphan
   that survived on the server appears in the Sync/Discard prompt.
4. **Discard** (sync-prompt) → server-only items by definition (the phone
   does not have them). The Discard flow calls `deleteNoteRemote(id)` for
   each, with a typed `yes delete` confirmation.
5. **Inbound `note-removed` WS events** are not honored on the phone.
   Following them would let a remote client delete the user's local
   notes, which contradicts the phone-as-source-of-truth model.

---

## The reconcile algorithm

```text
on boot or on every server reconnect:

  1. POST /notes  → metadata list from the server
  2. for each local item: POST /notes/upsert  (idempotent — server overwrites
     identical JSON; this is how we replicate offline mutations including
     QA appends made on synced items)
  3. server-only ids = serverList ids minus local ids
  4. if any server-only ids → prompt the user
```

Why force-push every item, not just dirty ones? Two reasons:

- **No dirty tracking needed.** The single phone is authoritative for any
  note it has. Re-upserting an unchanged note is a no-op on the server's
  filesystem (same JSON written twice). Total cost for ~100 notes at a few
  KB each is a few hundred KB transferred — negligible on LAN/Tailscale.
- **Covers all the edge cases for free.** New offline → pushed. Offline QA
  appends on previously-synced notes → pushed (the whole item including
  the new QA). Server-only-because-deleted-offline → caught by the
  set-difference. No special cases.

---

## The Sync / Discard prompt

When `reconcileWithServer` returns server-only items, `openSyncPrompt`
shows a modal:

> `N notes on the server aren't on this phone.`
>
> `[Sync] [Discard]`

- **Sync** → for each server-only id: `POST /note` to fetch full content,
  `addItem(item)` locally. Local cache now matches server. The modal
  closes. Re-runs in future reconciles will see no diff.
- **Discard** → opens a second modal with type-to-confirm:
  > `Are you sure?`
  >
  > `Type "yes delete" to confirm.`
  >
  > `[Delete] [Cancel]`
  >
  > The Delete button stays disabled until the input field exactly matches
  > `yes delete`. On confirm, each server-only note is removed via
  > `POST /notes/delete`.

The type-to-confirm specifically protects the **fresh install** case —
empty localStorage + populated server → all server items show as
"server-only" → prompt fires. A user who clicks Discard accidentally would
have to deliberately type `yes delete` to wipe their actual notes. We don't
need a "first-install" marker bit because the typing gate is sufficient.

---

## What's NOT in the design

- **No `syncedAt` field on Item.** Set-difference on IDs covers what we
  need; force-push handles mutation propagation.
- **No "N unsynced" chip.** Failures during ingest surface inline on the
  ingest attempt itself ("Couldn't save — server unreachable"). Reconcile
  on reconnect handles the rest silently.
- **No delete queue.** Delete always removes locally; the server call is
  fire-and-forget. Offline (or any failure) leaves the note as a
  server-only orphan, which surfaces through the next reconcile prompt.
- **No multi-phone coordination.** This is single-phone-per-server by
  design. WS `note-*` events from the server are still delivered for
  consistency (and so a future sibling client like a desktop app could
  participate), but the phone treats its own echoes as harmless.

---

## Files

| File | Role |
|---|---|
| `src/client/notes-sync.ts` | `reconcileWithServer`, `persistNote`, `deleteNoteRemote`, `fetchNoteRemote` |
| `src/client/doc-session.ts` | `getActiveServer()`. WS `note-*` events arrive but are not consumed by the phone. |
| `src/client/doc-registry.ts` | Single-server persistence under `nutshell:doc-servers` |
| `src/store.ts` | `setStoreMutationHooks` — wires upsert side-effects |
| `src/main.ts` | `runReconcile`, `openSyncPrompt`, `openDiscardConfirm`, `runSync`, per-note delete flow |
| `nutshell-server/lib/notes.js` | JSON-on-disk store at `<cwd>/notes/<id>.json` |
| `nutshell-server/index.js` | `POST /notes`, `/note`, `/notes/upsert`, `/notes/delete` |

## See also

- `nutshell-server/docs/api.md` — wire reference for the notes endpoints
- `docs/nutshell-server/architecture.md` — phone-side integration overview
- `AGENTS.md` — repo guide; the notes section here is the deep-dive
