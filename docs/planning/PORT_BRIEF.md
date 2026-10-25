# Port brief: merged conversations onto current upstream (READ FIRST)

## Situation

- Feature = "merged conversations" (merged rooms): several Matrix rooms shown as one conversation.
  Full functional spec: `/root/sable-next/docs/planning/merged-rooms-functional-spec.md`
  (design notes: `merged-rooms.md`, same folder; `README.md` explains the account-data recipe).
- OLD implementation (reference, do not edit): git commit `32b10d38d` in `/root/sable-next`
  (branch `merged-conversations`), on base `8c1fab155`. It is ONE squash commit. For any file,
  its feature changes are: `git -C /root/sable-next diff 8c1fab155 32b10d38d -- <OLD path>`.
- NEW target: branch `merged-conversations-v2` in the worktree `/root/sable-next/.worktrees/rebase`
  (based on current `upstream/main`, ~5000 commits newer). **ALL your edits happen in that worktree.
  Never edit /root/sable-next itself, never switch branches, never commit, never git stash.**
- The 50 files the old commit ADDED are already copied verbatim into the worktree (commit 70ea8c5e0:
  `src/lib/rooms/merge*.ts`, `Merge*.svelte`, `MergedRoomPage*`, tests ...). They were written against
  the OLD upstream API, so their imports/types are stale. The ~46 files the old commit MODIFIED
  (shared upstream files) still hold upstream's content; their feature edits must be re-applied by hand.

## What changed upstream (verified)

- Full rename/delete map old->new: `/root/sable-next/docs/planning/upstream-rename-map.txt`
  (format: `R<score>\told\tnew` or `D\told`). Examples:
  `room/TimelineList.svelte -> room/timeline/TimelineList.svelte`, `room/conversation.svelte.ts ->
  room/conversation/conversation.svelte.ts`, `room/MessageReactions.svelte -> room/messages/MessageReactions.svelte`,
  `room/pinned-events.svelte.ts -> room/timeline/pinned-events.svelte.ts`, `room/ThreadPanel.svelte` deleted
  (now `room/conversation/ThreadView.svelte`), `room/TypingIndicator.svelte` deleted (find the replacement
  with grep), `room/MembersDrawer.svelte -> room/members/`, `room/MediaViewer.svelte -> room/media/`,
  `room/bookmarks.svelte.ts -> rooms/bookmarks.svelte.ts`, `room/matrix-link.ts, join-address.ts -> rooms/`.
- `src/lib/core/commands.svelte.ts` (the `commands` object) was DELETED: commit d0e81d1a0 "replace command
  enum with a typed rpc router". Its replacement is the typed API in `src/lib/core/api/*.ts`
  (account.svelte.ts, rooms.ts, members.ts, messages.svelte.ts, search.svelte.ts, session.ts, ...) -
  grep there for the equivalent of each old `commands.x()` call. Types such as `RoomSummary` are no longer
  exported from `#src/generated/protocol`; look in `src/lib/model/model.ts` (WASM-backed model) and
  `src/lib/core/api/`. `#lib/ui/media-query.svelte.js` was deleted (find the new media-query helper by grep).
- Always grep the CURRENT code to confirm an identifier/path exists before using it. Do not invent APIs.

## Rules

1. Keep changes ADDITIVE and small in shared upstream files (this fork must keep merging upstream
   later): prefer new small helpers in `merge-*.ts` files and a few call-site hooks over rewriting upstream code.
   Follow surrounding code style, comment density, naming. Svelte 5 runes idiom as in neighbours.
2. Only touch the files in YOUR assignment. If you need a change elsewhere, do not make it;
   describe it in your final report ("NEEDS: <file>: <change>").
3. Write files in chunks of <= ~60 lines per tool call; write early.
4. Never search inside node_modules, .venv, **pycache**, dist, .svelte-kit. Use absolute paths.
5. Verification: run only targeted tests, from `/root/sable-next/.worktrees/rebase`:
   `pnpm exec vitest run <test file(s)>` (needs the built WASM in `src/generated/wasm`; if that
   dir is missing `sable_model.js`, report it and skip tests - do NOT try to build it).
   Do NOT run the full svelte-check or the whole test suite (shared, slow); the coordinator does.
   Type errors you can check cheaply by reading the code against the current definitions.
6. Final report (<= 40 lines): files changed, what you did per file, what you ran + exact result,
   anything unresolved, NEEDS list. Be honest: say what you did NOT verify.

## Verified API map old -> new (coordinator-checked; trust these)

- Type `RoomSummary` (old) == `RoomListItemView` (new), import from '#src/generated/protocol'.
  Room-list helpers now take `(room, rooms)`: see `roomPathId/roomPathParam/roomLabel/roomAvatarUrl/findRoomByPathId`
  exports in src/lib/rooms/room-list.svelte.ts (class `RoomList`, context `useRoomList`).
- Old `core.commands.X(...)` -> `core.rpc.<namespace>.<method>({named_args})` (generated `Rpc` type, protocol.ts line ~1935;
  namespaces: account auth calendar calls encryption members messages notifications packs personas push rooms search
  session spaces timeline widgets). Do NOT cat/grep protocol.ts broadly (huge lines): use `grep -n "name" ... | cut -c1-160`.
  Verified examples:
  - mark read: `core.rpc.timeline.markRead({ room_id, event_id, private_receipt: readReceiptIsPrivate(), thread_root: null, subscription, fully_read })`
    (see src/lib/features/room/RoomView.svelte:634; `readReceiptIsPrivate` from '#lib/settings/preferences.svelte.js')
  - set fully-read: `core.rpc.timeline.setFullyRead({ room_id, event_id })`
  - mark unread: `core.rpc.timeline.markUnread({ room_id, read_marker })`
  - room members: `core.rpc.members.list({ room_id, memberships: [] })` (memberships filter array)
  - via servers: `core.rpc.rooms.viaServers({ room_id })`
- Helpers that wrap rpc live in src/lib/core/api/*.ts (take `rpc: Pick<Rpc,'rooms'>` style args, e.g. createRoom/joinRoom in api/rooms.ts).
- `core` is obtained the same way neighbouring components do it (grep 'core' usage in RoomView.svelte).
- The old `CoreCommands` type is gone; type the dependency as `Pick<Rpc, 'timeline'>` etc. or take the `core` object type used by neighbours.
