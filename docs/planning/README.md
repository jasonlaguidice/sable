# Planning notes: MSC4140 + merged rooms

Coordination notes for two initiatives being worked on in this repo:

- [`msc4140.md`](msc4140.md) — scheduling delayed messages/events (MSC4140)
- [`merged-rooms.md`](merged-rooms.md) — merging chats into "merged rooms" backed by account data
  (originally called "phantom rooms" in early discussion — see the terminology note at
  the top of that doc)

These are living documents. Update them as work progresses instead of re-deriving
the same research in a fresh session — that's their whole purpose. Delete a section
once it's obsolete (e.g. a "gap" once it's closed) rather than letting it rot.

Both docs assume familiarity with the pattern below, so it's factored out here once.

## The one recipe you need for any new Core command

Sable-next's Svelte↔Rust boundary is a **generic JSON command bus**, not per-command
RPC bindings. Adding a brand new capability rarely touches the WASM layer at all.
Full 8-hop trace (worked example: `ScheduleMessage`) is in `msc4140.md` §"Architecture
trace" — short version:

```
Svelte component
  → src/lib/core/commands.svelte.ts   (hand-written typed wrapper, calls transport().send)
  → src/transport/{web,tauri}.ts      (envelope { id, command } over postMessage/IPC)
  → src/worker/core-worker-boundary.ts → wasm submitCommand(json)
  → crates/sable-wasm/src/lib.rs:213-221  submit_command — generic, deserializes any `Command`
  → crates/sable-core/src/dispatch.rs  Core::dispatch match arm
  → crates/sable-core/src/<domain>.rs  actual logic, calls matrix_sdk::Client
  → CommandOk/CommandErr → JSON → back up the same chain
  → src/generated/protocol.ts          (generated types, see below)
```

To add a new command:

1. **`crates/sable-core/src/protocol.rs`** — add a variant to `Command` and `CommandOk`
   (and `CoreEvent` if you need push-based reactivity, e.g. `MergedRoomsChanged` next to
   `SpaceSidebarChanged` at `protocol.rs:1415-1417`). Annotate `OwnedRoomId`/`OwnedEventId`
   fields with `#[cfg_attr(feature = "typegen", specta(type = String))]` (pattern at
   `protocol.rs:325-329`).
2. **`crates/sable-core/src/dispatch.rs`** — add the `Command::YourVariant => ...` arm in
   `Core::dispatch` (`dispatch.rs:171`). Template: `SpaceSidebar`/`SetSpaceSidebar` arms at
   `dispatch.rs:2177-2189`.
3. **Implement the logic** in a module under `crates/sable-core/src/` (register in
   `lib.rs`'s `mod` list). If it needs to react to sync pushes, add a `watch_*` handler in
   `watchers.rs` (template `watch_space_sidebar`, `watchers.rs:318-339`) and wire it into
   `Core::start_session` (`accounts.rs:531-590`).
4. **`crates/sable-wasm/src/lib.rs`** — usually **no change**. Only binary-payload ops
   (media upload/download) get bespoke `#[wasm_bindgen]` methods; plain JSON commands ride
   the generic `submit_command` path automatically.
5. **Regenerate TS types**: `mise run generate:types` (Specta-driven, overwrites
   `src/generated/protocol.ts`). CI checks freshness via `mise run check:types`. Per
   CONTRIBUTING.md: after touching `protocol.rs`, regenerate and commit the generated file.
6. **`src/lib/core/commands.svelte.ts`** — add the hand-written typed wrapper (this file is
   *not* generated). Template: `spaceSidebar`/`setSpaceSidebar` at `commands.svelte.ts:576-588`.
7. **Svelte consumption** — if you added a `CoreEvent`, subscribe via
   `core.subscribeEvents((event) => { if (event.type !== 'your_event_type') return; ... })`.
   Template: `SpaceSidebar.start` (`sidebar-layout.svelte.ts:37-41`) or `AccountSync.start`
   (`account-sync.svelte.ts:56-61`).

**Shortcut for anything backed by simple account data**: skip steps 1–4 entirely.
`Command::AccountData`/`SetAccountData` (`protocol.rs:338-345`, `dispatch.rs:1093-1122`)
already read/write *any* account-data event type generically, and
`CoreEvent::AccountDataChanged` already fires on *any* incoming account-data sync push
(`watchers.rs:46-69`). Just add a `SyncedDocument` to `src/lib/settings/sync-documents.ts`
and register it in `src/routes/(app)/+layout.svelte:162-181`. See `merged-rooms.md` for
why this is the recommended path for that feature specifically.

## Account-data naming convention actually used in this codebase

| Prefix | Use | Example |
|---|---|---|
| Reused third-party/MSC namespace | Cross-client compat, another client already owns the type | `im.ponies.user_emotes`, `in.cinny.spaces`, `pl.chrome.bookmarks.index`, `fi.mau.msc4461.per_message_profiles.v3` |
| `moe.sable.app.<field>` | Individual **profile fields**, one key per field | `moe.sable.app.bio`, `moe.sable.app.name_color` |
| `moe.sable.next.<name>` | Whole **custom documents**, Sable-only | `moe.sable.next.workspace`, `moe.sable.next.drafts`, `moe.sable.next.scheduled` |

New Sable-only account-data documents should default to `moe.sable.next.<name>`
**unless there's a deliberate reason to use a neutral, non-Sable-branded namespace
instead** — e.g. merged rooms uses `org.shadowdrake.merged_rooms` specifically because
the feature isn't considered Sable-specific (see `merged-rooms.md` Round 9 for the
full reasoning: `org.matrix.msc####.*` doesn't fit since this needs no server/protocol
change, and `im.ponies.user_emotes` — this codebase's own `image_packs.rs` — is the
precedent for a neutral vendor namespace becoming a de facto cross-client standard
without ever going through the MSC process). Don't assume every future feature should
follow the merged-rooms precedent — ask if it's ambiguous.

## Contribution policy note

CONTRIBUTING.md bars AI-derived contributions and requires a DCO sign-off certifying
human authorship. This was raised with the repo owner directly (2026-09-11); their
explicit decision was to proceed normally — this doesn't block AI-assisted work here.
Don't re-raise it. (Recorded in Claude's persistent memory for this project too.)
