# Merged rooms — merging chats, storing config in account data

Research date: 2026-09-11. See `README.md` in this folder for the shared command-bus
recipe and account-data conventions referenced throughout.

## ✅ Confirmed design (from the maintainer, 2026-09-11)

The user (a heavy Matrix-bridge user — bridges many chat networks into one Matrix
account instead of running a dozen separate apps) wrote this design after discussing
with the sable-next project maintainers. It is **not a complete spec** — an interview
process is underway to fill in the remaining details (see "Open questions" at the
bottom, which is now the live/working section of this doc). Treat everything in this
section as confirmed intent; do not re-litigate it without the user raising it again.

**Terminology note**: this feature was originally described and discussed with the
maintainers as "phantom rooms." The user's own reasoning for that name, given directly
(2026-09-11): _"they aren't REAL matrix rooms that get created. they are 'Merged
Rooms' by concept. They are phantoms in that they don't exist for real. Since we are
talking about MERGING existing matrix rooms with this process I chose 'phantom' to
describe the fake rooms created, because the word 'phantom' does not overlap."_ —
i.e. "phantom" was deliberately chosen to avoid ambiguity between the _process_
(merging real rooms) and the _result_ (a fake room that was never actually created on
the homeserver). After discussion (see Round 9 below), the user is fine adopting
**"merged room(s)"** as the technical term anyway, event type
`org.shadowdrake.merged_rooms`, aware of this original distinction. The quote
immediately below and the "What research found" section further down preserve the
original "phantom room" wording verbatim, since they document what was actually
said/searched at the time — everything else in this document uses "merged room."

> Rooms (target bridged/DM rooms) could be selected manually and merged together. The
> original underlying rooms would continue to exist and be unmodified. The client
> presents a phantom room which represents all of the selected merged chats into a
> single room. The child rooms designated to be merged are still present, just
> cosmetically hidden.
>
> The phantom merged room would simply display all messages from all of the
> designated child rooms both inbound and outbound. When receiving a message from any
> of the designated child rooms, the message is displayed in the merged phantom room.
>
> For sending messages: a picker is added next to the send button which designates
> which service/target child room to send that message to — icon ideally from the
> child room's parent space, otherwise some other designator. (Reference UX: old
> Google Messages' multi-SIM sender picker; **disa.im's unified-conversation model is
> the explicit target** — "I'm planning on it working exactly like that.")
>
> The actual message sent just goes to the designated child room normally — everything
> there works unmodified. This is a display/routing layer on top of ordinary rooms, not
> a new kind of room.
>
> Default send target auto-follows the child room the last message was _received_
> from; a toggle disables that and pins the target to the last _manually_ selected
> child room instead.
>
> **Hard requirement**: on a non-Sable Matrix client using the same account, there
> should be no discernible difference that merged chats were used in Sable — child
> rooms must look completely untouched. Primary plan: store the merge mapping in a
> Matrix account-data field (private, per-user — other clients simply won't recognize
> the custom event type and will render every room normally). Fallback if that doesn't
> pan out: empty placeholder rooms carrying the merge metadata as room state instead
> (acknowledged as visible/worse; only a fallback).

**Architecturally validating finding**: the account-data plan is sound specifically
_because_ of how Matrix account data works — a global account-data event of a type a
client doesn't recognize is simply ignored by that client, never specially rendered.
So `org.shadowdrake.merged_rooms` (Pattern B below) satisfies the "no discernible
difference on other clients" requirement for free, with no extra design work — Element
et al. will just never look at it and show every room normally.

**Confirmed, not speculative, from this description**:

- Merge membership is **manual**, user-initiated (not auto-detected).
- Child rooms are **N-to-1** (plural — "all of the designated child rooms" — no
  indication of a 2-room cap).
- The timeline **must be a genuine interleaved merge** (inbound + outbound from every
  child room), not a lighter "linked rooms" UI — this locks in the "new subsystem"
  timeline-aggregation work flagged below as necessary, not optional.
- Sending is **routing only** — composing in the merged room just dispatches an
  ordinary send to whichever real child room is currently targeted by the picker. No
  new send-side protocol logic; the entire novelty is on the read/aggregation side and
  the picker UI.
- Default target selection has two modes (auto-follow last-received vs. pinned-manual)
  — a per-merged-room (or global?) toggle, TBD in interview.

### What research found (superseded by the confirmation above, kept for context)

- **Old Sable's only "phantom" hits** are unrelated UI bugs: "phantom" unread dot
  badges and "phantom notifications" for pre-existing messages (timing/dedup bugs, not
  a room-merging feature). PRs `#883`, `#688` (old `SableClient/Sable`).
- **Old Sable is a fork of [Cinny](https://github.com/cinnyapp/cinny)**, confirmed via
  its README and docs.sable.moe — worth knowing if hunting for prior art further
  upstream.
- **Closest real prior art in old Sable: duplicate-DM _prevention_, not merging.**
  [PR #1810](https://github.com/SableClient/Sable/pull/1810) `fix(direct): reuse the
  existing chat when messaging a user` fixed `getDMRoom` to match against `m.direct`
  account data at _creation_ time, avoiding a new duplicate DM room. This establishes
  that "two rooms for the same person" is a known problem class in this codebase's
  lineage — but the shipped fix only prevents new duplicates going forward; it does
  nothing for DM pairs that already have two+ separate rooms today, which is presumably
  the actual gap "phantom rooms" is meant to close.
- **sable-next upstream** (`SableClient/sable-next`): zero hits for "phantom" or
  "merge" in code, issues, or PRs. No GitHub Discussions enabled on either repo.
- **Wider Matrix ecosystem, different terminology, same problem space**:
  - [matrix-spec-proposals issue #859 / older room-merge discussion](https://github.com/matrix-org/matrix-spec-proposals/issues/859) —
    a 2017 proposal for a server-side `m.room.redirect` mechanism (IRC-netsplit
    motivated). Never became an MSC, still open/unimplemented.
  - `m.room.tombstone` + `predecessor`/`successor` (room version upgrades) — the one
    merge-_adjacent_ mechanism that actually shipped in the spec. Clients render a
    continuous timeline across the old/new room pair. Built for room-version upgrades
    specifically, not for merging two independently-created DM histories — but it's the
    closest real precedent for "make two rooms feel like one continuous conversation,"
    and worth reading if the phantom-room UX ends up wanting timeline continuity.
  - Beeper "unified chats" — aggregates a contact across bridged networks, but done
    **server-side at the bridge/homeserver layer**, not via client-local account data.
    Different architecture than what "storing the required data in matrix account
    data" implies.

This matches the confirmed design closely: a client-side virtual room, no real
`room_id`, aggregating real rooms, mapping stored in account data under
`moe.sable.next.*`. The old Sable PR #1810 (`getDMRoom` dedup) and the "duplicate DMs"
framing are still useful context for _why_ someone ends up with multiple rooms for one
conversation, even though the user's actual scenario is bridge-network fragmentation
(one contact reachable over several bridged networks, e.g. WhatsApp + Signal + a
native Matrix DM), not literal accidental duplicates.

## Architecture reference for implementation

The existing codebase machinery a later agent will build on, written while the design
was still being nailed down — now confirmed by the full interview log further down,
but kept here as-is since it remains accurate background reading.

### Account data: two patterns exist, Pattern B is recommended here

**Pattern A — bespoke Rust module** (`bookmarks.rs`, `image_packs.rs`, `personas.rs`,
and `spaces.rs` for reactivity):

- Read: `client.account().fetch_account_data(GlobalAccountDataEventType::from(...))` →
  `Raw` → typed serde struct or `Value` (`image_packs.rs:22-64`, `personas.rs:413-431`).
- Write: build `Raw::<AnyGlobalAccountDataEventContent>::from_json_string(...)`, then
  `client.account().set_account_data_raw(event_type, raw)`
  (`bookmarks.rs:42-58`, `personas.rs:433-449`).
- Guard read-modify-write races with `self.account_data_lock: Mutex<()>` (`lib.rs:86,200`).
- Exposed via dedicated `Command`/`CommandOk` variants + hand-written view structs.
- **Real-time reactivity to remote sync pushes requires extra work**: only `spaces.rs`
  does this today, via a typed `#[derive(EventContent)]` struct, a dedicated
  `watch_space_sidebar` handler (`watchers.rs:318-339`) wired into
  `Core::start_session` (`accounts.rs:586`), and a dedicated `CoreEvent`.

**Pattern B — generic raw account-data channel** (recommended, lowest effort):

- `Command::AccountData{event_type}` / `Command::SetAccountData{event_type, content}`
  (`protocol.rs:338-345`, generic `dispatch.rs:1093-1122`) already read/write _any_
  account-data type as raw JSON.
- `CoreEvent::AccountDataChanged{event_type}` already fires for _any_ incoming
  account-data sync push, unconditionally (`watchers.rs:46-69`) — reactivity is free.
- Frontend: `src/lib/settings/account-sync.svelte.ts` (`AccountSync` class) takes a list
  of `SyncedDocument{eventType, snapshot(), adopt(content), debounceMs?}`
  (interface `account-sync.svelte.ts:12-18`), auto-pulls on the matching
  `account_data_changed` event, auto-pushes debounced (default 2000ms).
- Real examples to copy: `src/lib/settings/sync-documents.ts:45-147`
  (`workspaceDocument`, `draftsDocument`, `scheduledDocument`, etc.) — each is
  `{eventType, snapshot(), adopt()}`; `adopt` returns `false` on unrecognized content to
  fall back to local state.
- Registration: `src/routes/(app)/+layout.svelte:162-181` — push docs into
  `syncDocuments`, `accountSync.start(core, syncDocuments)` in an `$effect`.

**Recommendation**: `org.shadowdrake.merged_rooms` as the event type, a new
`mergedRoomsDocument: SyncedDocument` in `sync-documents.ts`, versioned content shape
`{ v: 1, merges: [...] }` (pattern already used elsewhere in that file). **Zero new
Rust code needed** unless instant (non-debounced) cross-device reactivity turns out to
matter more than the ~2s debounce Pattern B gives for free — only reach for Pattern A
(bespoke module + dedicated `CoreEvent`, `spaces.rs`-style) if that's a real requirement.

### Local persistence: nothing extra needed

`store.rs` only persists the **login/session registry** (access tokens, device IDs),
not account data — account data is always fetched live through the `matrix-sdk`
client's own state store, which already persists everything durably via normal sync
(SQLite natively / IndexedDB on WASM). A new account-data-backed feature is
automatically durable with no `store.rs` changes.

### Room modeling: no owned "Room" struct — real constraint on synthetic rooms

- There's no Sable-authored room data model. The room list is the SDK's own live
  objects (`matrix_sdk::Room`, `matrix_sdk_ui::room_list_service::RoomListItem`).
  `protocol::RoomSummary` (`protocol.rs:1666-1701`) is a **read-only projection**
  rebuilt on every diff (`view::room_summary`, `view.rs:76-131`) — not an independently
  keyed entity.
- **`RoomSummary.room_id` is typed `OwnedRoomId`** (ruma's real `RoomId`, enforces
  `!opaque:server_name` grammar at parse time). **A synthetic id cannot be smuggled
  through this field unless it's also a syntactically valid Matrix room ID** — this is
  a hard type-system constraint, not a convention that can be bent.
- The room list itself is streamed from `matrix_sdk_ui::RoomListService`
  (`subscriptions.rs:25-103`, sliding-sync diffing of _real_ joined/invited rooms only)
  — it will never emit a synthetic row on its own. Sable enriches/maps each diff
  (`view.rs:61-131`) then re-emits `CoreEvent::RoomListDiff{diffs: Vec<VectorDiff<RoomSummary>>}`
  — since Sable controls this `Vec` before emitting, injecting synthetic
  `VectorDiff::Insert` entries here is _possible in principle_ but forces the
  synthetic-id question above.
- **Two viable approaches**, in order of preference:
  (a) Keep merged rooms as a **fully separate list/event type in the frontend**,
  merged into the sidebar only at render time — avoids the `OwnedRoomId` typing
  wall entirely, no protocol changes to `RoomSummary`.
  (b) Inject synthetic rows into the real `RoomListDiff` stream — requires either
  minting synthetic ids that still parse as valid `RoomId` (fragile, risks
  colliding with the real Matrix namespace) or changing `RoomSummary.room_id` to a
  plain `String`/new union type, which is a **protocol-wide breaking change**
  touching `protocol.rs`, `view.rs`, and every frontend consumer keyed on
  `room.room_id` (`room-list.svelte.ts:20-37`, `spaces.ts:11-44`, etc.).
  Start with (a) unless there's a concrete reason merged rooms must be indistinguishable
  from real rows at the type level.
- **Timelines are strictly single-room and this is the hard part.**
  `Core.timelines: Mutex<HashMap<OwnedRoomId, CachedTimeline>>` (`lib.rs:88`), one
  `matrix_sdk_ui::timeline::Timeline` per room (`timelines.rs:28-183`,
  `room.timeline_builder()`), one diff stream per subscription
  (`subscriptions.rs:107-217`). **There is no existing abstraction for merging N
  timelines into one.** Building this requires: subscribing to N per-room timelines
  concurrently, interleaving their `TimelineItemView`s (likely by `origin_server_ts`)
  into one synthetic ordered vector, and emitting new `TimelineDiff`-shaped updates
  keyed on a synthetic id — reusing only the generic `VectorDiff`/`TimelineItemView`
  protocol types, **not** the room-keyed caching/subscription plumbing (which hard-requires
  a real `room_id` throughout `timelines.rs`). Budget this as a genuinely new subsystem,
  not an extension of existing code.

### Existing "grouping" UI precedent — clustering, not aggregation, and that's the key distinction

- `src/lib/spaces/sidebar-layout.ts` (`SidebarItemView`: `{kind:'space', room_id}` or
  `{kind:'folder', id, name, content: roomId[]}`) and its reactive store
  `sidebar-layout.svelte.ts` (`SpaceSidebar`, backed by `Command::SpaceSidebar`/
  `SetSpaceSidebar`, `spaces.rs:111-157`) manipulate **ordered lists of real room-id
  references** — each room keeps its own row, timeline, and identity. This is UI-only
  clustering, zero timeline machinery involved.
- `src/lib/rooms/spaces.ts` (`spaceUnreadCounts`, lines 5-47) is the closest existing
  _aggregation_ precedent: sums unread/highlight counts across a space's descendant
  rooms into one number. This is scalar aggregation (a badge count) computed
  client-side from already-separate `RoomSummary` rows — **not** timeline aggregation.
  Good template if a merged room needs an aggregate unread badge without a merged
  timeline.
- **Bottom line**: folders/spaces solve "group these rooms visually," which a merged
  room could reuse for _where its sidebar row sits_ (if given a room-id-shaped
  identity per the discussion above). They do not solve "merge these rooms into one
  timeline," which is the actually novel part of this feature.

### Personas system — confirmed unrelated

`personas.rs` (810 lines) + `src/lib/personas/*.ts` is a PluralKit-style
multiple-identity system (per-message display name/avatar/pronouns stamping,
`fi.mau.msc4461.per_message_profiles.v3`). It keys personas _by room_ only to
remember "which persona is active in this room" (a plain `BTreeMap<String, ...>`
selection map) — never to filter or scope which rooms a persona can see. No reusable
pattern here for room aggregation; can be treated as unrelated.

## Command/protocol registration recipe

Same generic recipe as any new command — see `README.md`. For this feature
specifically, prefer the **Pattern B shortcut** (add a `SyncedDocument`, no Rust
changes) unless synthetic room-list/timeline work (see above) forces a dedicated
`Command`/`CoreEvent` pair anyway, in which case follow the full recipe and use
`spaces.rs`/`sidebar-layout.svelte.ts` as the closest end-to-end template (it's the
only existing feature that combines account-data storage + a dedicated reactive
`CoreEvent` + sidebar rendering, which is structurally the closest match to what a
merged-rooms feature will need).

### Room hiding: no existing mechanism to piggyback on

Checked for a "hidden/archived room" concept already in the codebase to reuse for
"cosmetically hidden" child rooms — there isn't one.
`crates/sable-core/src/view.rs:529-538` (`room_tags`) only reads the two _standard_
Matrix `m.tag` values (`m.favourite`, `m.lowpriority`) into `RoomSummary.tags` for
sidebar sorting/grouping — no filtering/exclusion logic exists anywhere in
`rooms.rs`/`view.rs`/the frontend room-list code. **Implication**: hiding child rooms
from Sable's own sidebar will need new client-side filtering — likely the cleanest
approach given approach (a) above (keep merged rooms as a separate frontend
construct): filter any room whose id appears in the merged-rooms account-data
mapping's child list out of the rendered sidebar list, purely at render time in the
frontend, touching no room state and no standard tags (consistent with the "no
discernible difference elsewhere" requirement — standard tags like `m.lowpriority`
_are_ visible to other clients, so they're the wrong tool here even though they
technically exist).

### Composer picker UI: closest existing precedent

The confirmed design's "picker next to the send button, icon-based, changes what
happens on send" has no exact precedent yet, but the **scheduled-send feature's
composer dock** (`docs/planning/msc4140.md` — `ComposerDoor.svelte`,
`RoomComposer.svelte:967-975`) is the closest structural analog: an optional
control conditionally rendered next to the compose box, wired via a callback prop.
Worth reviewing when this gets built, purely for dock/layout conventions — the
behavior is unrelated.

## Open questions for the user

**Answered by the confirmed design above**: what a merged room is; that merging is
manual; N-to-1 (not just pairwise); that the timeline must be a genuine merge (not a
lighter linked-rooms UI); that sending is pure routing to an unmodified child room;
that the primary storage plan is account data, with room-metadata as an explicit
fallback if that doesn't pan out.

### Interview log (2026-09-11)

**Round 1 — answered:**

- **Read receipts**: sync real receipts to each child room when the merged room is
  read. Unread state must stay accurate on other clients/devices, not just look right
  inside the merged view. Implementation note: sending a room read receipt normally
  targets one event in one room — this needs to fan out per-child-room to whichever
  event in that room was most recently shown as read in the merged view.
- **Merge editing**: full editing required from v1 — add/remove child rooms from an
  existing merged room, and fully dissolve a merge (un-hiding the children) without
  data loss. Design the account-data schema and any UI around this being a living,
  editable list, not a create-once construct.
- **Notifications**: always identify as the merged room (name/icon), never the real
  hidden child room's identity — consistent with the "child rooms are invisible in
  Sable's own UI" requirement extending to notifications, not just the sidebar.
- **Picker icon source**: most of the user's own bridged rooms are already organized
  into per-network Matrix spaces, so parent-space-icon lookup will work for the common
  case — **but this must not be a hard requirement**. Needs a defined fallback (Sable's
  own icon) plus a per-child-room manual override (user can upload/specify a custom
  icon). So icon resolution order is: **manual override → parent-space icon → Sable
  fallback icon.** This means each entry in the child-room list (not just the merged
  room as a whole) needs an optional icon field in the account-data schema.

**Round 2 — answered:**

- **Message source badge**: yes, every message in the merged timeline shows a
  per-message service/source indicator (small icon), not just the picker state.
  Reuses the same icon-resolution chain as the picker (manual override → parent-space
  icon → Sable fallback) per message's origin child room.
- **Auto-follow semantics**: default is inbound-driven auto-swap (picker follows
  whichever child room most recently _received_ a message), confirmed **not**
  affected by the user's own sends. This is a **per-merged-room toggle** (not global)
  to pin the picker to whatever it was last manually set to instead.
- **Merged room identity**: name/avatar auto-derived from a **user-designated
  "primary" child room** (one of the merged rooms is marked primary; its avatar is
  copied). The room **name** is stored directly in account data (simple, no extra
  design needed). Per-room/per-network **custom icon upload** is explicitly deferred
  to a stretch goal, not v1 — the user flagged uncertainty about _where_ an uploaded
  custom icon would even live on the Matrix server. **Technical note for whenever this
  is picked up**: this is more tractable than it sounds and already has precedent in
  this codebase — `crates/sable-core/src/image_packs.rs` (custom
  emoji/stickers, `im.ponies.user_emotes`) already implements exactly this pattern:
  upload an image via the ordinary Matrix media repo (`POST /_matrix/media/v3/upload`,
  yielding an `mxc://` URI), then store just that URI string in account data —
  identical to how a normal room avatar state event works. No new upload mechanism
  needed when this stretch goal is tackled; follow `image_packs.rs`'s upload path.
- **Mixed encryption**: yes, expected (native E2EE DMs merged with unencrypted bridge
  rooms) — per-message encryption status must be flagged explicitly in the merged
  view (not just rendered silently the way a single room would).

**Round 3 — answered:**

- **Room scope**: DMs/1:1 only for v1. **Detection mechanism, confirmed already
  solved in this codebase**: `RoomSummary.is_direct` (`protocol.rs:1673`) is already
  computed and exposed to the frontend today, backed by matrix-sdk's own
  `room.is_direct()` (`view.rs:346-347`, `Core::room_summary` `view.rs:96`), which
  itself reads the standard `m.direct` global account-data event under the hood. **No
  new detection work needed** — the room-picker UI for building a merged-room merge
  just needs to filter candidate rooms to `is_direct === true`.
- **Reply-to behavior**: confirmed — replying to a specific message in the merged
  timeline auto-locks/snaps the send-target picker to that message's actual child
  room for that send (unavoidable given Matrix replies can't cross rooms; the picker
  should visibly reflect the snap so it's clear which service the reply is really
  going out on).
- **Feature scope for v1**: room info/details panel and message search (across all
  merged child rooms) are in scope. Voice/video calls are explicitly out of scope.
  (Note: the multi-select question was mistakenly sent as single-select — the answer
  above was given as free text covering all three items despite the UI limitation.)
- **Draft behavior**: one shared draft regardless of which child room the picker is
  currently targeting — not a separate draft per service.

**Round 4 — answered:**

- **History scope / merged-timeline storage — resolved design, not just a preference**
  (user asked to discuss the mechanics, not just pick an option — see the writeup
  below, which folds into and supersedes the original three-option framing):
  - **No new persistent storage is needed for merged timeline content, at all.** Two
    separate things were being conflated: (1) the merge _configuration_ (which real
    rooms belong to a merged room, name, primary flag) — the small JSON blob already
    planned for account data, fully designed, not the concern here; (2) the merged
    _timeline content_ itself — this needs **zero new storage**. Every child room's
    events are already fully durable via matrix-sdk's own state store (SQLite native /
    IndexedDB on WASM) through ordinary sync, exactly like any other room today (see
    "Local persistence" above). The merge is a purely client-side, **in-memory,
    ephemeral computation** performed each time the merged room is opened: subscribe
    concurrently to each child room's existing `matrix_sdk_ui::timeline::Timeline`
    (each already backed by that durable store) and interleave their currently-loaded
    items by `origin_server_ts` into one synthetic ordered view. Nothing about this
    needs a new database schema or a merged-event cache.
  - **Concrete plan satisfying "current state forward, fetch what's visible, paginate
    on scroll, don't eagerly backfill everything"**: each per-room `Timeline` already
    exposes standard matrix-sdk-ui pagination (`paginate_backwards`-style, the same
    primitive that powers ordinary infinite-scroll in any single room today).
    - **On first open**: seed the merged view purely from whatever window each child
      room's `Timeline` already has loaded live from sync (typically the recent
      messages — already loaded, zero extra fetch). This alone satisfies "from
      current state forward" with no work.
    - **On scroll-to-top**: trigger backward pagination on whichever child room(s)
      currently sit at the oldest edge of the merged view's visible window, re-merge,
      repeat. Lazy, on-demand, not a bulk operation.
  - This resolves the original three-way framing (forward-only vs. full backfill vs.
    "not sure") as a bit of a false choice — the actual design is **instant-and-live
    plus lazy-on-scroll**, which is simultaneously the simplest to build and gives full
    history depth when the user actually scrolls for it, with no slow "merge everything
    on creation" step.
- **Merge creation UX**: both entry points, confirmed. Primary flow: right-click /
  long-press a room in the DM list → multi-select additional rooms → complete merge.
  A dedicated central management page is desired but **not mandatory** — see note
  below, the aggregated room-info panel likely covers this need without a separate
  page. A visual designation (highlight/border) for merged rooms in the DM list is an
  explicit **stretch goal**, not required for v1. **Deleting a merged room = unmerge**
  (restores normal visibility to the child rooms; does not delete any real messages —
  consistent with "child rooms continue to exist and be unmodified").
- **Room info panel**: aggregated view listing all merged child rooms, confirmed.
  **Implementation note**: this panel is the natural place to also handle add/remove
  of child rooms (the "full editing" requirement from Round 1) — likely satisfies the
  "central management place, ideally but not required" desire from the same answer
  without needing a separate dedicated settings page as a hard v1 requirement.
- **Search results**: one interleaved list across all merged child rooms, same
  ordering model as the timeline itself — no source grouping/labeling needed.

**Round 5 — answered:**

- **Unread badge**: yes, summed across all (hidden) child rooms — reuses the existing
  aggregation pattern already in the codebase (`spaceUnreadCounts`,
  `src/lib/rooms/spaces.ts:5-47`) as a direct template.
- **Room exclusivity**: **not enforced**. Explicitly not because shared membership
  across multiple merged rooms is a desired feature — the user considers it an
  edge case nobody will realistically hit — but because building a
  validation/exclusivity constraint is unnecessary engineering effort for that
  near-zero-probability case. **Implication for implementation**: don't add
  cross-merged-room uniqueness checks when writing the account-data schema/UI; if a
  room happens to be listed in two merged rooms, both independently subscribe to it
  and both legitimately show its messages/badge count — that's accepted, unprevented
  behavior, not a bug.
- **Child room removal** (room left/bridge disconnected/etc.): **not a priority**,
  explicitly deferred — no special handling required for v1. Whatever naturally
  happens (e.g. that child's `Timeline` subscription presumably errors or goes stale)
  is acceptable for now.
- **Hiding scope**: hidden from the flat top-level Direct Messages list **only** —
  **still visible normally inside its parent space/folder's own room list.** (Note:
  this was the non-default option in how the question was framed — a deliberate
  choice, not an oversight. Likely rationale: a per-network space, e.g. "WhatsApp,"
  stays useful as an unfiltered view of everything on that network, while the flat DM
  list is specifically what gets decluttered by merging.) **Implementation
  consequence**: the sidebar-hiding filter must be scoped to wherever the flat DM list
  is rendered, not applied as a global "exclude from every room list" filter — needs
  care to not accidentally over-hide inside space/folder views.

**Round 6 — answered:**

- **Expected scale**: small and bounded — roughly one (occasionally two) room per
  bridged service, up to **7-10 bridged services at most**. So a merged room merges
  on the order of **≤10 children**, and a simple picker UI (no search/filter needed)
  is confirmed sufficient. Good news for the timeline-merge subsystem too: N
  concurrent per-room `Timeline` subscriptions where N ≤ ~10 is a very manageable
  scale, not a perf concern worth over-engineering for.
- **Mute behavior**: the merge's own mode is a **bulk setter** over its children's
  notification settings, not a separate overlay. Each child room keeps its own
  notification rule (`room.notification.room`: `all` | `mentions` | `mute`, or unset
  to follow the account default) and that per-child rule is the single source of
  truth for what actually happens to a message. Choosing a mode on the merge writes
  it to every joined child's own rule at once — a real room-setting write, visible to
  the user's other devices and clients, with an undo — and any single child can then
  be overridden back the other way (including "follow the account default", which
  drops its rule again). A merge with no rule that all its children share reads as
  **Mixed** in the UI. (Revised 2026-09-15: this round originally asked for an
  independent, merge-only mute toggle and treated the children's own mute states as
  irrelevant, which would have meant a merge-level override invented for merges
  rather than the plain per-room setting everyone already understands.)
- **Initial picker default**: the designated primary child room, for a merged room
  with no message activity yet through Sable.

**Round 7 — answered:**

- **Minimum children**: a merged room auto-unmerges (dissolves) if editing ever drops
  it to one remaining child — a one-child "merge" isn't kept around. **Implementation
  note**: the add/remove-child mutation in the room-info panel must check the
  resulting count and trigger full dissolution (restore visibility, delete the
  merged-room account-data entry) rather than just removing one entry from a list.
- **Merged-child indicator**: no banner/indicator needed when opening a hidden child
  room directly via its space/folder — it should open exactly as if merging never
  happened, full stop.
- **Merge confirmation**: no confirmation dialog — applies immediately once rooms are
  selected, consistent with the operation being cheap/lossless/fully reversible.

**Round 8 — answered:**

- **Pin semantics**: option (b), confirmed — "pinned" mode reverts to and stays on the
  **last room manually picked by the user specifically**, tracked separately from
  wherever auto-follow may have last moved the picker. **Schema implication**: the
  account-data record needs a distinct `last_manual_target` (or equivalently named)
  field per merged room, not just a single "current target" field — auto-follow mode
  computes the displayed target live (most recent inbound message's child room) and
  never overwrites this stored field; only an explicit user pick does.
- **Target state sync**: **yes, synced across devices via account data** — confirmed,
  see below, this generalizes to everything about the feature.
- **Platform scope**: all platforms equally for v1 (desktop, web, mobile via
  Tauri/Android/iOS) — the picker and merged timeline are core to the feature, not a
  power-user desktop-only add-on.

### Confirmed: everything lives in account data, nothing stored elsewhere

The user asked directly: _"I predict any data required for room merging to be stored
in account state, if you were thinking of storing data somewhere else I'd need to
know."_ **Confirmed — that prediction is correct, nothing in this design needs storage
outside Matrix account data.** To be fully explicit about what that includes, since
the design has grown a fair number of small pieces of state across 8 rounds:

- The child-room list per merged room (the core mapping).
- The designated primary child room (for name/avatar derivation).
- The merged room's own name (stored directly, not derived).
- Per-child-room icon overrides (stretch goal, deferred — see Round 2).
- The auto-follow vs. pinned toggle, **per merged room**.
- The `last_manual_target` field for pinned mode (Round 8, above).
- Per-child notification settings — **not merge state**: each child keeps its own
  `room.notification.room` rule (`notifications.rs:32,42`'s `RoomNotificationMode`,
  backed by ordinary Matrix push rules, keyed by that child's real `room_id`, and
  already synced account-wide by the core). Nothing is stored about a merge's
  notification behaviour: the merged view reads each child's own rule (or the
  account default where a child has none) to decide what a message gets, and the
  merge-level mode in the UI writes that rule to every joined child rather than
  reading or remembering a mode of its own. A merge therefore stores no name-,
  icon- or notification-side field beyond the child list itself.

None of this requires Pattern A (bespoke Rust module) — it's all one JSON document
under Pattern B (`org.shadowdrake.merged_rooms`, see "Account data" section above),
read/written generically via the existing `Command::AccountData`/`SetAccountData`
channel, synced automatically to every device via ordinary Matrix account-data sync,
and invisible to non-Sable clients since they won't recognize the event type. No new
Rust code is needed for the data layer itself — only for the room-list filtering and
timeline-merge subsystem described earlier, which are display-logic, not storage.

**Round 9 — answered (naming/namespace, not requirements):**

- User rejected the originally-proposed `moe.sable.next.phantom_rooms` outright,
  wanting to discuss conventions first since **"this feature likely isn't specific to
  only Sable."** Real Matrix account-data naming tiers, for reference: `m.*` (reserved
  for the official spec, off-limits), `org.matrix.msc####.*` (used while an actual
  numbered MSC is in review — not the right fit here since this is pure client-side
  account data with no server/protocol change, unlike `msc4140.md`'s subject), and
  vendor reverse-DNS namespaces (where nearly everything cross-client-but-informal
  actually lives — `im.ponies.user_emotes` for custom emoji is the closest real
  precedent: never went through the MSC process, became a de facto standard purely
  because multiple clients chose to read/write the same string, and its neutral,
  non-client-branded naming likely helped that adoption).
- Chose to pick a **deliberately neutral, non-Sable-branded namespace now** rather
  than ship under `moe.sable.*` and migrate later (this codebase does have a proven,
  zero-disruption migration precedent for that — `personas.rs`'s v2→v3 transparent
  fallback — but the user preferred not to defer this decision).
- First proposal, `m.shadowdrake.merged_rooms`, was **caught and corrected**: a
  leading bare `m.` is the reserved core-Matrix-spec prefix (`m.direct`,
  `m.push_rules`, etc.), not a valid reverse-DNS domain segment — using it would read
  as "official spec" to any Matrix-aware tooling/developer and risks colliding with a
  real future `m.*` type. **Final, confirmed**: `org.shadowdrake.merged_rooms` (domain
  `shadowdrake.org`, owned by the user).
- Terminology: **"merged room(s)"** adopted as the technical term, replacing "phantom
  room(s)" — see the terminology note at the top of this document for the user's
  original reasoning behind "phantom" (deliberately distinguishing the merge _process_
  from the fake, never-server-created _result_) and confirmation they're fine with the
  rename regardless.
- **This document has been fully renamed** (file, title, all forward-looking
  technical prose) from "phantom room(s)" to "merged room(s)" and from
  `moe.sable.next.phantom_rooms` to `org.shadowdrake.merged_rooms` as of this round —
  a future agent should not encounter stale "phantom" references anywhere in this repo
  except inside the two explicitly-preserved historical quotes (the confirmed-design
  blockquote and the "What research found" section), which intentionally keep the
  original wording as a record of what was actually said/searched.

**Round 10 — answered (2026-09-14, ahead of Phase 4): auto-follow's real semantics,
significantly refined from the original Round 2 framing.**

Round 2 described auto-follow as if it were a continuously-live computation
("picker follows whichever child room most recently received a message"). Working
through a concrete multi-session example with the user revealed that's not quite
right — auto-follow is **event-triggered**, not continuously recomputed on every
render. Corrected model:

- **Two, and only two, moments re-trigger the auto-follow computation** (only while
  `auto_follow` is `true` — when it's `false`, none of this applies at all; see
  "pinned mode" below): (1) **navigating into the conversation** — confirmed this
  means _any_ time you open this merged room, not just a fresh app launch; switching
  to a different chat and back within the same running session re-triggers it too,
  matching `MergedTimeline`'s own subscription lifecycle (fresh each time you
  navigate in) — no new "is this a cold start" concept needs building. (2) **a new
  inbound message arriving while the conversation is already open.**
- **What each trigger computes, confirmed to be the _same_ rule for both**: whichever
  child room has the single most recent message, full stop — **sent or received**.
  This is a real change from Round 2's "not affected by the user's own sends" — that
  statement turns out to only describe the period _between_ triggers (see below), not
  the triggers themselves. Concrete example the user gave, confirming this precisely:
  open a conversation where Telegram had the last activity → Telegram selected. Pick
  Instagram manually, send a message over it, close the app. Reopen later with no new
  reply yet → **Instagram** is now selected (your own last send is the most recent
  activity overall, so the open-time recompute picks it) — not reverted to Telegram.
- **Between triggers, whatever's currently selected just stays selected** — this is
  where "not affected by your own sends" actually lives: sending a message while the
  conversation is already open does _not_ cause the picker to jump to wherever you
  just sent it, and does not cause it to jump anywhere else either, until the next
  trigger (a fresh open, or a new inbound message) fires. A manual pick sticks the
  same way: it is not instantly overridden by some live auto-computation running in
  the background — it just sits there as the active target until superseded by the
  next open, the next inbound message, or another manual pick. **This resolves the
  original Round 8/Phase 4-prep question about whether a manual pick should
  implicitly disable `auto_follow`: it doesn't need to, and shouldn't** — the toggle
  stays exactly as the user set it; a manual pick is simply _also_ what's currently
  showing until the next trigger fires, at which point `auto_follow` (if still on)
  is free to recompute and override it again. This is a materially different, simpler
  mechanism than either option originally proposed to the user — confirmed against a
  second example (manual-pick-to-Discord, then a fresh inbound Telegram message
  arrives while reopening → Telegram wins, the earlier Discord pick doesn't persist
  past that trigger) and the user agreed this is the intended behavior.
- **Reply-to auto-lock (Round 3) behaves as exactly this same mechanism — a real
  manual pick, not a separate transient concept.** Confirmed with a concrete example:
  replying to an _older_ message from a different child room (e.g. Discord, while the
  picker was showing Telegram) snaps the picker to Discord for that send, and it
  **stays on Discord afterward** too — treated no differently than if the user had
  tapped Discord in the picker directly (updates `last_manual_target`, sticks until
  the next trigger). No special-casing needed in the implementation — reply-lock and
  a direct picker tap are the same code path.
  - **Stretch goal, not blocking Phase 4**: a brief visual indicator when a reply
    silently changes the active target (so it's not a surprise next time you type),
    e.g. a small toast/flash. Not required for v1; note and move on.
- **Terminology check, resolved**: "reply" throughout this whole design (Round 3
  and this round) means the existing quoted-reply feature already in this app (the
  "replying to: [quoted message]" banner above the composer) — **not** Matrix's
  separate Threads feature (`thread_root`/`thread_summary`). No thread-specific
  behavior is implied anywhere in this doc.
- **Per-message source visual treatment — already built in Phase 3b, not still
  open.** The user asked whether a way to tell which service each message came from
  is in scope; it already shipped (`TimelineItem.svelte`'s `sourceBadge`, the same
  icon-resolution chain — manual override → parent-space icon → Sable fallback — used
  elsewhere), plus a separate per-message encryption flag. The user's new ideas
  (color-coding messages by service — faintly tinting the bubble, or a colored dot
  near the timestamp/read-status instead of an icon, possibly with
  user-reassignable colors) are **alternative visual treatments for that
  already-satisfied requirement**, not new scope — recorded here for a future
  visual-design pass; the current icon-badge implementation stands as-is unless a
  later phase deliberately revisits it.

**Round 11 — answered (2026-09-15): all ten Phase 5/6 open questions from the
post-Phase-4 research pass.** Full detail folded into the "Needs the user's input"
sections under each phase below; summarized here as the interview record.

1. **Background/OS push notification scope — recommended, not yet finally confirmed.**
   User asked for the downsides before deciding (see the coordinating session's answer,
   reproduced in full at the top of the Phase 5 section below). Recommendation given:
   skip for v1, foreground/in-app identity only — the background case requires
   overriding server-sent push-payload data (not filling a gap), has a real
   staleness-across-devices failure mode unique to background operation, and would be
   the first real consumer of an existing-but-never-wired-up mechanism. Severity of
   skipping is low (a background notification shows the real, accurate child-room name
   — just not merge-branded). **This one specific item still needs the user's actual
   go-ahead next session** — everything else in this round is fully resolved.
2. **Notification grouping**: yes — messages from different children of the same merge
   should coalesce into one OS notification per merge (not one per child).
3. **Notification click-through destination**: opens the **merged room**, not the real
   child room — and, new scope beyond the original question, **the send-target picker
   should also be set to the child room the notification was actually about**,
   exactly the same `pickTarget`/reply-lock mechanism from Phase 4, just triggered by
   a notification click instead of a reply or edit. This applies to "attempting to
   open a child room by that method" generally, not just the notification banner
   itself — i.e. any deep-link/navigation path that would otherwise land on a hidden
   child room should redirect to its merge with the picker locked to that child.
4. **Landing page after self-dissolve**: back to the DM list — confirmed unimportant
   beyond that, no need to consider navigating into a restored child instead.
5. **Creation flow shape**: **confirmed in favor of the dialog-based picker**, not a
   literal inline multi-select. User's own words: "searching for rooms via the forward
   menu style would be better so let's do that" — `MessageForwardDialog.svelte`'s
   search+checklist shape, opened from a "Merge with…" item on the existing
   `RoomOptionsMenu`, is the confirmed design, not just the cheapest option.
6. **Name/primary at creation**: confirmed — both default silently (primary = the room
   the flow was started from, name = that room's current name), no extra input step,
   both editable later via Phase 5's panel.
7. **Sidebar merge management before Phase 5 exists**: no Phase 6 stopgap needed —
   confirmed fine to wait for Phase 5's room-info panel. **General working philosophy
   stated here, worth keeping in mind broadly, not just for this question**: "We
   should be working to a functional proof of concept while taking note of ancillary
   side issues that pop up along the way to be corrected later." Don't over-scope a
   phase trying to close every gap discovered along the way — note it, keep moving,
   fix later.
8. **Mobile surface for "Merge with…"**: use the existing desktop-only dropdown as-is
   for now; a mobile bottom-sheet variant is explicitly deferred as a future polish
   item, not decided against — just not now, per the same working philosophy as #7.
9. **Flagging already-merged rooms in the creation picker**: do nothing — no
   exclusion, no visual warning. Confirmed not a current concern.
10. **Search query shape**: confirmed — build the dedicated `merge:` query operator
    (mirrors `space:`'s existing resolver shape, one clean chip), not the
    zero-backend-change multiple-`in:`-tokens alternative. User: "add a merge chip."

## Remaining smaller items, treated as reasonable defaults rather than asked about

Not raised in the interview; recorded here as an assumption so a future agent doesn't
have to guess _or_ re-ask about something this low-stakes. Flag to the user if any of
these turns out to matter more than expected during implementation:

- **Edits/redactions** in a child room should reflect live in the merged view — this
  falls directly out of "everything works in an unmodified manner" and out of
  subscribing to each child room's live `Timeline` (edits/redactions are just normal
  timeline item updates, not a special case to build).
- **Reactions** likewise render normally per-message, no special handling — same
  reasoning.
- **Typing indicators**: default assumption — sending a typing indicator only targets
  whichever child room the picker currently points at (not broadcast to all merged
  rooms); showing incoming typing indicators from any child room in the merged view is
  a nice-to-have, not required.
- **Matrix threads**: out of scope unless raised — bridged rooms rarely use native
  Matrix threads, and DMs are unlikely to develop them either.

## Account-data schema (draft v1)

One document, `org.shadowdrake.merged_rooms`, holding every merge the user has
configured — not one event type per merge (consistent with Pattern B and the small
expected scale, ≤10 children each, handful of merges total, Round 6).

```jsonc
{
  "v": 1,
  "merges": {
    // key = client-generated synthetic id (e.g. a UUIDv4 string), stable for the
    // life of the merge — this is the "room id" the frontend uses everywhere a real
    // room_id would normally go (sidebar row key, mute lookup, subscription key,
    // read-state bookkeeping), per "Room modeling" §(a) above. Never a real Matrix
    // room id, never sent anywhere as one.
    "b6e1e6b2-...": {
      "name": "Jane Doe", // Round 2: stored directly, not derived
      "primary": "!abc123:example.org", // Round 2/6: source of avatar + initial
      // picker default; must be one of children[].room_id.
      // Deliberately a discrete field, NOT
      // children[0] — array position is not a
      // safe place to hang identity given editing
      // is a hard requirement (Round 1): removing
      // a room from the middle of the array would
      // otherwise silently reassign primary as a
      // side effect, with no explicit signal that
      // the merge's name/avatar source just
      // changed. Cost of the extra field is
      // negligible at this scale; the footgun
      // avoided is real. Removing the room
      // currently marked primary must be handled
      // as an explicit case (fall back to another
      // child, or prompt) rather than an implicit
      // reindex.
      "children": [
        { "room_id": "!abc123:example.org", "icon": null },
        { "room_id": "!def456:example.org", "icon": null },
        // icon: mxc:// URI string, or null to fall through the resolution chain
        // (manual override -> parent-space icon -> Sable fallback icon, Round 1).
        // Upload mechanism was tentatively deferred (Round 2) over uncertainty
        // about where a custom icon's media would live — that concern turned out
        // to be based on a mistaken model of Matrix media (see note below); the
        // field exists regardless so landing this later needs no schema migration.
      ],
      "auto_follow": true, // Round 2/8: true = picker follows most
      // recent *inbound* message's child room,
      // computed live, never written back here.
      // false = picker pinned to last_manual_target.
      "last_manual_target": "!abc123:example.org",
      // Round 8: the last room the user
      // *deliberately* picked (via the send
      // picker OR a reply-to auto-lock, Round 3
      // — see note below). Seeded to `primary`
      // at merge creation. Only an explicit user
      // action overwrites this — auto-follow
      // movement never does.
      // No notification mode lives in this document. Each child room keeps its
      // own `room.notification.room` rule — `all` | `mentions` | `mute`, or
      // absent to follow the account default — and that per-child rule is the
      // single source of truth for what a merged conversation does with an
      // incoming message. A `notifications` key left over from an older build
      // is ignored when parsing (parsing drops it, so it never survives a
      // round trip) and feeds nothing.
    },
  },
}
```

Notes/open items for whoever implements this:

- **Icon upload — moved into v1 scope (user decision, 2026-09-11).** Originally
  deferred (Round 2) over a since-resolved concern about media/room lifecycle (see git
  history of this doc / conversation log for the full reasoning — uploaded media lives
  in the uploader's own homeserver content repo, not in any room, so it isn't affected
  by a room's lifecycle). **Concrete upload path, already proven in this codebase**:
  `commands.uploadMedia(mime, bytes)` (`commands.svelte.ts:1381-1382`, backed by
  `crates/sable-wasm/src/lib.rs:297` `upload_media`, already wired through both the web
  and Tauri transports) returns an `mxc://` URI directly. `src/lib/platform/
  persona-avatar.ts` (`importPersonaAvatar`) is a **working, minimal reference
  implementation of exactly this flow** — fetch/convert bytes, call `uploadMedia`,
  return the URI — for setting a persona's avatar. A merge-icon uploader is the same
  shape: pick/fetch an image, call `uploadMedia`, store the resulting URI in a
  child's `icon` field via the store's `setChildIcon` mutation. No new Rust work
  needed. This confirmed the feature was never blocked on anything technical.
- **Timeline merge: frontend, not Rust — decided.** See "Implementation plan" Phase 3
  below for the full reasoning; recorded here too since it affects this schema's
  consumers. Nothing in this schema needs to change either way.
- **Does a reply-to auto-lock (Round 3) also update `last_manual_target`?** Not
  explicitly asked. Recommend yes — replying to a specific message is as deliberate a
  target choice as tapping the picker directly, and treating it otherwise would mean
  the pinned target silently reverts to something stale right after a reply. Flag to
  the user if this feels wrong once built.
- **Minimum-children enforcement (Round 7)**: enforce at the point of removal (client
  mutates the document) — if removing an entry would leave `children.length < 2`,
  delete the whole `merges["<id>"]` entry instead of writing a 1-child merge.
- **Versioning**: top-level `v` follows the `sync-documents.ts` convention (see
  `workspaceDocument` etc.) for future migrations — bump and add fallback parsing
  the same way `personas.rs` handles its v2→v3 move, don't overwrite the shape
  in place.
- **Field naming**: illustrative here (`merges`, `children`, `lastManualTarget`, etc.) —
  not yet bikeshedded with the user; fine to adjust for consistency with whatever
  casing/style convention the actual `SyncedDocument` implementation ends up using
  (check sibling documents in `sync-documents.ts` for the prevailing style first).

## Implementation plan / build order

**Phase 1 — data layer (no new Rust). STATUS: done.** Added
`mergedRoomsDocument: SyncedDocument` to `src/lib/settings/sync-documents.ts` per the
schema above; registered it in `src/routes/(app)/+layout.svelte` (import + the
`syncDocuments` array — the existing per-document `$effect` push loop picked it up with
no other change needed). Added `src/lib/rooms/merged-rooms.svelte.ts` — a `$state`-backed
`MergedRoomsStore` class (singleton export `mergedRooms`) exposing the parsed merge map
plus mutation helpers, mirroring `PersonaStore`'s class shape as directed, and
`src/lib/rooms/merged-rooms.svelte.test.ts` (36 tests, all passing). The actual
icon-upload _UI_ (file picker + calling `uploadMedia` + `setChildIcon`) still belongs
with whichever phase builds icon-related UI, not this one — Phase 1 only needed the
mutation to exist.

**As-built notes (differences from the draft schema above):**

- **Wire format is camelCase, not snake_case.** The draft schema above illustrated
  `room_id`, `auto_follow`, `last_manual_target`; the sibling documents already in
  `sync-documents.ts` (`workspaceDocument`, `scheduledDocument`, i.e. everything under
  `moe.sable.next.*`) all serialize their own custom fields as camelCase
  (`roomId`, `dueTs`, `openFolders`, ...) — snake_case only appears where a document
  reuses an existing third-party/spec wire shape verbatim (`recentEmojiDocument`'s
  `recent_emoji`, straight from `m.recent_emoji`). Since `org.shadowdrake.merged_rooms`
  is a brand-new shape with no existing consumer to match, it follows the prevailing
  in-repo convention instead: `primary`, `children: [{ roomId, icon }]`, `autoFollow`,
  `lastManualTarget` — plus, as originally built, a merge-level `notifications` field
  (see the next bullet for what became of it). Top-level `v`/`merges` keys are
  unchanged from the draft.
- **The merge-level `notifications` field no longer exists (removed 2026-09-15).**
  Phase 1 stored one `NotificationModeView` (`"all" | "mentions" | "mute"`,
  `#src/generated/protocol`) per merge as a self-contained overlay, and the UI's mode
  picker wrote that field. It is now neither written nor read: a stored
  `notifications` key is dropped while parsing, so it silently disappears from the
  account-data document at the first edit of that merge. Notification behaviour comes
  from each child's own `room.notification.room` rule instead — the same real
  per-room setting a non-merged room uses — and `merge-rows.ts`/`MergeInfoDialog`
  compute the mode to display from those per-child rules (`mergeNotificationMode` in
  `merge-notifications.ts`, `NotificationModeView | 'mixed'`).
- Final store API, all on `MergedRoomsStore` (instance methods; `mergedRooms` is the
  exported singleton), matching the task list one-for-one:
  - `get list(): MergedRoom[]` — `{ id, ...merge }[]`, the reactive map's list view.
  - `merges: Record<string, Merge>` — the reactive map itself (`$state`).
  - `createMerge(name: string, childRoomIds: readonly string[], primaryRoomId: string): string`
    — dedupes `childRoomIds`, throws if fewer than 2 remain or `primaryRoomId` isn't
    among them; returns the new synthetic id (`crypto.randomUUID()`); seeds
    `lastManualTarget` from `primary`, `autoFollow: true`, `notifications: 'all'`.
  - `addChild(mergeId: string, roomId: string, icon?: string | null): void` — no-op if
    already a child; no cross-merge exclusivity check (Round 5, intentional).
  - `removeChild(mergeId: string, roomId: string): void` — no-op if merge/child not
    found; auto-dissolves via `dissolveMerge` if it would drop below 2 children (Round
    7); reassigns `primary` (and `lastManualTarget` if it pointed at the same room) to
    the first remaining child when the removed room was primary. **Reviewed and
    confirmed with the user (2026-09-11) as the intended behavior, not a placeholder**
    — no UI prompt is planned for this case.
  - `dissolveMerge(mergeId: string): void` — deletes the entry; no-op if absent.
  - `rename(mergeId: string, name: string): void`
  - `setPrimary(mergeId: string, roomId: string): void` — throws if `roomId` isn't a
    current child.
  - `setAutoFollow(mergeId: string, enabled: boolean): void`
  - `pickManualTarget(mergeId: string, roomId: string): void` — throws if `roomId`
    isn't a current child.
  - `setNotifications(mergeId: string, mode: NotificationModeView): void` — gone since
    2026-09-15, along with the `notifications` field it wrote: the mode picker writes
    the children's own rules through `setMergeNotificationMode` in
    `src/lib/features/merge/merge-notifications.ts` instead, so there is no
    merge-level mode left to store.
  - `setChildIcon(mergeId: string, roomId: string, icon: string | null): void` — throws
    if `roomId` isn't a current child.
  - `replace(merges: Record<string, Merge>): void` and the module-level
    `parseMerges(value: unknown): Record<string, Merge>` are the sync glue used by
    `mergedRoomsDocument`'s `snapshot`/`adopt` — not part of the task's mutation-API
    list, but needed for the account-data round trip and worth knowing about for later
    phases that read `mergedRooms.merges` directly.
  - Mutation methods that require an existing merge (`addChild`, `rename`,
    `setPrimary`, `setAutoFollow`, `pickManualTarget`, `setNotifications`,
    `setChildIcon`) throw on an unknown `mergeId`; `removeChild`/`dissolveMerge` are
    idempotent no-ops instead, matching typical delete semantics.
- `pnpm exec vitest run` (scoped to the new test file plus `src/lib/settings` and
  `src/lib/rooms`): 152 tests passed, 0 failed. `oxlint` (plain and `--type-aware`) and
  `eslint --max-warnings 0`, both scoped to the touched files: clean. `svelte-check`
  across the whole project: 0 errors/warnings attributable to these changes (3
  pre-existing errors remain, all about the generated WASM module not being built in
  this environment — unrelated to this phase).

**Phase 2 — room-list filtering + sidebar row. STATUS: done.** Filters any
`children[].roomId` present in _any_ merge out of the flat Direct Messages list
specifically (Round 5 — space/folder views are untouched). Synthesizes one sidebar row
per merge: name/avatar from `primary` (live-read from that child room's `RoomSummary`,
not cached), unread/highlight/marked summed across children (reusing `addUnread` from
`src/lib/rooms/spaces.ts`, the same aggregation shape `spaceUnreadCounts` already uses),
sort timestamp = the most recent `latest_event` across all children (kept live via
`$derived`, so the row reorders correctly as new messages arrive in any child — same as
a real room would), merged into the normal DM list and sorted together by that
timestamp — not appended/segregated separately.

**As-built notes:**

- **Files touched**: `src/lib/features/sidebar/merge-rows.ts` (new — pure functions,
  no Svelte/DOM dependency) + `merge-rows.test.ts` (new, 10 tests); `RoomNav.svelte`
  (extended, not rewritten) + `RoomNav.svelte.test.ts` (7 new component tests added
  to the existing 17). No Phase 1 files were touched.
- **`MergeRow` shape** (`merge-rows.ts`), what a merge is synthesized into for
  rendering purposes: `{ id, name, avatarUrl: string | null, unread, highlight,
  marked: boolean, timestamp: number }`. `avatarUrl`/`unread`/`highlight`/`marked`/
  `timestamp` are all recomputed live from `roomList.rooms` on every render (never
  cached), matching the "live-read" requirement above. A child not currently present
  in `roomList.rooms` (not loaded yet, left, bridge disconnected — Round 5/7, "not a
  priority") contributes nothing to any of these rather than throwing; a merge with no
  resolvable children at all still renders (empty counts, `timestamp: 0`, `avatarUrl:
  null`), it just sorts as if it had no activity.
- **`buildMergeRow`/`buildMergeRows`** (pure, unit-tested) do the synthesis;
  `mergedChildRoomIds` (pure, unit-tested) returns the union of every merge's child
  room ids for the DM-list filter — a union, not a single-owner map, since Round 5
  leaves cross-merge membership unenforced on purpose.
- **Wiring into `RoomNav.svelte`**: `RoomNavRow` gained one new optional field,
  `merge?: MergeRow`, rather than a new sibling variant in the `RoomNavItem` union —
  a merge row is a `RoomNavRow` with `kind: 'room'`, `room` left `undefined`, and
  `merge` set; its `roomId`/`key` is the merge's synthetic id. This was enough to ride
  along for free through everything that only cares about `roomId`/`key` (visible-room
  ordering for keyboard next/prev-room cycling, the dangling href fallback below,
  `markRoomsRead`'s existing `!room` skip for `markSectionRead`). Every place that
  branches on `room === undefined` for something that _does_ matter for a merge (name,
  avatar, `muted`/`unread`/`highlight`/`marked`, the `UnreadBadge` `dm` prop, the
  collapsed-section and section-unread rollups) now checks `item.merge` explicitly
  first, per the process note — the pre-existing `!room` fallbacks were built for a
  different case (a stale/missing room reference) and silently produced wrong
  behavior for a merge (e.g. `muted = !room || …` forced every merge row to read as
  muted, zeroing its badge).
- **Avatar fallback when nothing resolves**: renders `Avatar` _without_ the `RoomIcon`
  children snippet real rows pass (that snippet's glyphs — hash/lock/globe — encode
  real-room join-rule/space semantics that don't apply to a merge), so it falls
  through to `Avatar`'s own built-in fallback: the merge name's initials. No new
  fallback glyph component was built.
- **Dangling click-through, confirmed non-crashing**: a merge row's `href` is produced
  by the _existing_ `roomHref` fallback (`row.room` is `undefined`, so it already
  built `roomPathParamFromId(row.roomId)` before this phase) — unchanged, no new code
  needed for this. Traced the full path a click takes: `/(app)/direct/[roomId]` →
  `RoomOrForumPage.svelte` (not `joined`) → `RoomPage.svelte` (not `joined`) →
  `JoinBeforeNavigate.svelte`, which calls `core.commands.roomPreview(mergeId, …)`,
  catches the rejection (a merge id isn't a syntactically valid Matrix room id/alias)
  and sets `failed = true` — the same degrade-gracefully path already used for any
  stale/unrecognized room link today. No crash, no new UI built for this state, per
  the explicitly pre-approved gap (Phase 3b owns the real destination — see below;
  Phase 3 itself turned out to be data-layer only, not the page).
- **Decision forks surfaced during implementation, both now resolved (2026-09-14)**:
  1. **A mute now hides the badge, same as a real room — asked the user, they
     confirmed yes.** Originally shipped with `muted` hardcoded `false` for merge rows
     (mute-_consumption_ UI was scoped as later work, and Round 6's mute discussion is
     specifically about push/in-app delivery, Phase 5 — so this was a real, defensible
     fork, not an oversight). Asked directly rather than picking either way; user
     chose "mute hides the badge, same as a real room." Fixed at the time by reading a
     merge-level `merge.notifications` overlay off `MergeRow` — **since replaced (2026-
     09-15)**: the badge now takes each child's own core-resolved badge count and
     simply adds them, so muting (or a `mentions`-only/quiet setting on) a child
     hides exactly what it would hide on that child's own row, with no merge-level
     narrowing step in between. See the next bullet for the current shape.
  2. **`UnreadBadge`'s `dm` prop hardcoded `true` for every merge row — reviewed,
     confirmed correct, not reopened.** This one isn't actually a fork: every merge is
     a merge of DM rooms by construction ("Room scope: DMs/1:1 only for v1," Round 3),
     so `dm={true}` is a direct, sound consequence of an already-made decision, not an
     invented default. Left as-is.
- **The merged row's badge is a plain sum, with no merge-level narrowing (2026-09-15)**
  — the earlier shape (one `unread`/`highlight`/`marked` check gated on a single
  `merge.notifications` overlay, first `muted ? 0 : …`) meant a merge that contained
  _any_ muted or mention-only child silently showed a badge those children would each
  have hidden on their own, and vice versa, because a merged view and its rows are
  now deliberately the same thing. `mergeUnread(merge, byId, unreadFor)`
  (`src/lib/rooms/merge-unread.ts`) folds each joined child's own count through the
  same `RoomUnread` function a single room uses, and `RoomNav.svelte`/
  `room-jump.ts`/`merge-actions.ts` feed it `roomList.badgeUnreadFor` — the core-
  resolved per-room badge counts — so the global badge defaults and per-room "quiet"
  settings apply inside a merge exactly as they do outside one, one child at a time.
  A merge with no joined child has nothing to add up and reads as fully read.
- **Tests**: `pnpm exec vitest run` scoped to `src/lib/features/sidebar`,
  `src/lib/rooms`, `src/lib/settings` — 222 tests passed, 0 failed (`merge-rows.test.ts`
  10/10, `RoomNav.svelte.test.ts` 25/25 including 8 merge-row cases: row appears,
  children excluded, correct recency position, summed badge count, muting the merge
  itself suppresses its badge, a muted _child_'s mute is irrelevant to the merge's own
  badge, initials fallback, primary avatar picked up, no link back to a child id).
  `oxlint` (plain and `--type-aware`) and `eslint --max-warnings 0`, all scoped to
  touched files: clean. `svelte-check`
  across the whole project: found the same 3 pre-existing WASM-module-not-built errors
  Phase 1 already noted as unrelated/environmental, 0 errors attributable to this
  phase (an earlier pass surfaced 2 real narrowing errors from this phase's own code,
  fixed per the wrinkle noted above, then reconfirmed clean).

**Folder/Space nesting — investigated and resolved (2026-09-11): explicitly out of
scope, DM-list placement only.** `SidebarItemView::Folder.content` (`protocol.rs:1917`)
is strictly `Vec<OwnedRoomId>`; the wire storage underneath
(`StoredItem::Folder.content`, `spaces.rs:27`) is permissive (`Vec<String>`), but the
read-side conversion (`items()`, `spaces.rs:63-79`) silently drops any entry that
doesn't parse as a real `RoomId` via `filter_map` — a merge id smuggled in would
**silently vanish** from the folder, not error. The write side can't even construct
one, since building `Vec<OwnedRoomId>` requires successful parsing. Supporting this
would need a real (if bounded) change: relax `Folder.content` to `Vec<String>` too and
move room-vs-merge-id resolution to the frontend. **Asked the user directly: they only
need correct placement in the main DM list (what's implemented in this phase);
folder/Space nesting is explicitly not needed. No `protocol.rs` change for this
phase.**

**Phase 3 — timeline merge, data layer. STATUS: done.** The one genuinely new
subsystem, split into two dispatches once the shape of the work was better
understood: this phase covers only the `MergedTimeline` data layer and the
interface extraction that lets the existing rendering component consume it —
**no UI, rendering, or routing**. Wiring a merged timeline into an actual visible
page is **Phase 3b**, below, and has not started.

**Architecture decision — settled: frontend, not Rust.** The "Room modeling" section
above originally framed this as Rust-side work (subscribing to N
`matrix_sdk_ui::timeline::Timeline`s inside `Core`, emitting synthetic
`TimelineDiff`s); weighed against a frontend-only approach and decided against Rust
for three reasons: (1) confirmed small scale (≤10 children, Round 6) removes Rust's
main advantage, efficiency at scale; (2) nothing _else_ in this plan actually needs
the interleaved stream — the unread badge is a sum over each child's existing count
(Phase 2), and notification re-badging (Phase 5) is just a reverse lookup (which
merge owns this `room_id`), so there's no second consumer that would benefit from a
centralized Rust computation; (3) keeping the merge in the frontend avoids any new
`Command`/`CommandOk`/`CoreEvent` surface, keeps `Core`'s own model honest (it stays
exclusively about real rooms — `Core.timelines` is fundamentally `room_id`-keyed),
and matches what this feature actually is: a display-layer trick, not a protocol
concept. Concretely: the existing `Command::SubscribeTimeline`/`paginate` are already
generic per-room with no backend changes needed, so the frontend subscribes to each
child's timeline independently (already a proven pattern — thread timelines already
run alongside a room timeline concurrently) and interleaves the resulting
`TimelineItemView[]`s into one merged view.

**As-built notes:**

- **Files touched**: `src/lib/rooms/merged-timeline.svelte.ts` (new — `MergedTimeline`,
  `ActiveMergedTimeline`, `activeMergedTimeline()`) + `merged-timeline.svelte.test.ts`
  (new, 12 tests); `src/lib/rooms/timeline.svelte.ts` (added the exported
  `TimelineSnapshot` interface — no changes to `RoomTimeline` itself, which satisfies
  it structurally with zero changes); `src/lib/features/room/TimelineList.svelte`
  (`Props.timeline` retyped from the concrete `RoomTimeline` class to
  `TimelineSnapshot`); `src/lib/features/room/TimelineReadReceipt.svelte` (`Props.timeline`
  retyped from `RoomTimeline` to `Pick<TimelineSnapshot, 'items' | 'mode'>` — this file
  isn't a Phase 1/2 file and wasn't originally in scope, but `TimelineList.svelte`
  itself passes its `timeline` prop straight through to this child component
  (`<TimelineReadReceipt {timeline} …>`), so retyping `TimelineList`'s prop alone would
  not have compiled otherwise; narrowed to exactly the two fields this component reads,
  per interface segregation, rather than widening it to the full `TimelineSnapshot`).
  No other Phase 1/2 files touched.
- **`TimelineSnapshot`** (`timeline.svelte.ts`): the exact read-only reactive shape
  `TimelineList.svelte` (and, transitively, `TimelineReadReceipt.svelte`) consume off a
  timeline — `items`, `loading`, `hasSnapshot`, `backwardPagination`,
  `forwardPagination`, `error`, `mode` — verified against the component's actual field
  reads, not assumed. `TimelineList.svelte` never calls a method on its `timeline`
  prop directly (pagination is triggered via separate `onRequestHistory`/
  `onRequestFuture` callback props the parent wires up), so this read-only shape is the
  whole contract.
- **`MergedTimeline`** (`merged-timeline.svelte.ts`) composes one real `RoomTimeline`
  per child room id, started live (`.start(roomId, null, false)`, mode fixed to
  `{kind:'live'}` for v1 — no focused-event/thread support for a merge). Public shape:
  `items` (every child's items unioned and sorted ascending by `timestamp` — verified
  empirically that `RoomTimeline.items` is oldest-first, index 0 = oldest, matching how
  backward pagination prepends older history, from the existing
  `timeline.svelte.test.ts` pagination tests), `itemRoomIds` (see deviation 1 below;
  **not** part of `TimelineSnapshot`, additional to it), `loading`, `hasSnapshot`,
  `backwardPagination`, `forwardPagination`, `error`, `mode`, plus
  `start(childRoomIds)`, `stop()`, `paginateBackward(count)`, `paginateForward(count)`.
  `hasSnapshot`/`loading` wait for every child's own `start()` to resolve before
  flipping (no progressive reveal), which falls out naturally from awaiting
  `Promise.allSettled` over every child's `.start()` — `RoomTimeline.start()` doesn't
  resolve until its own `hasSnapshot` is already set, so blocking on all of them is
  sufficient, no extra reactive plumbing needed. A child that fails to subscribe is
  excluded with a `console.warn`, not surfaced as an error, unless _every_ child fails
  (mirrors `buildMergeRow`'s existing "missing child is an accepted edge case, not an
  error" philosophy from Phase 2). `paginateBackward(count)` repeatedly retargets to
  whichever non-`'end'` child currently holds the oldest loaded item, capped at
  `MAX_BACKWARD_RETARGET_ROUNDS = 20` rounds (mirrors `TimelineList.svelte`'s own
  `MAX_EMPTY_REFILLS` safety-cap pattern); the merge's own `backwardPagination` becomes
  `'end'` only once every child has. `paginateForward` is a live-mode no-op returning
  `true`, matching `RoomTimeline.paginateForward()`'s own live-mode short-circuit —
  confirmed by reading `TimelineList.svelte` directly: both of its `onRequestFuture`
  call sites gate on `timeline.mode.kind !== 'live'`, so a live-mode merge is never
  asked to paginate forward at all. Lifecycle mirrors `ActiveRoomTimeline`/
  `activeRoomTimeline()` exactly (`ActiveMergedTimeline`, owner-symbol-gated
  start/stop), keyed by `(CoreClient, merge id)` instead of just `CoreClient` since one
  client can have several merges open across its lifetime. `stop()` mid-`start()` is
  race-safe via the same session-counter pattern `RoomTimeline` itself uses — a
  session bump makes an in-flight `start()`'s late-arriving results tear themselves
  down instead of resurrecting merged state.
- **Two deliberate deviations from the dispatch's literal directives, flagged rather
  than silently applied — full reasoning in the code comment atop `MergedTimeline`**:
  1. `itemRoomIds` ended up `WeakMap<TimelineItemView, string>` (keyed by item
     _identity_), not `ReadonlyMap<string, string>` keyed by `item.id` as directed.
     Reason: `TimelineItemView.id` is `matrix_sdk_ui`'s per-`Timeline`-instance
     `unique_id()` (`crates/sable-core/src/view.rs:626`) — stable within one room's
     timeline but **not** guaranteed unique across different rooms' timelines (each
     child's own counter starts independently, so two children's items can plausibly
     share an `id`, especially early messages in each room). A plain
     `Map<string,string>` keyed by that value would silently misattribute one of two
     colliding items to the wrong room (last write wins) — a real problem for a field
     explicitly earmarked to drive per-message routing (pin/bookmark/edit "to the
     correct underlying room"). Keying by the item object itself is collision-proof by
     construction. Confirmed this doesn't affect `TimelineList.svelte`'s own rendering
     identity: `TimelineIdentityTracker` keys primarily by the globally-unique
     `event_id`/`transaction_id`, only falling back to `item.id` for content-less
     synthetic markers, with its own further disambiguation on top.
  2. `backwardPagination`/`forwardPagination` are updated only by `MergedTimeline`'s
     own orchestration (sampled from each child at well-defined points), not
     reactively mirrored from every child's background `timeline_pagination` event —
     unlike `items`/`itemRoomIds`, which _are_ kept fully live via a `timeline_diff`
     listener. Reason: a child's `backwardPagination` can independently flip due to its
     own live-mode settle timer (up to `PAGINATION_DIFF_SETTLE_TIMEOUT` = 2s _after_
     its `paginateBackward()` promise already resolved) — reactively mirroring that
     into the merge risked exactly the flicker/race the settle mechanism exists to
     avoid, and would conflict with the merge's own orchestration deciding when a
     retarget round is "done". Net effect: the merge's pagination state updates
     promptly on every explicit `paginateBackward()` call and is conservative (never
     falsely reports `'end'`) in between.
- **Caught during my own review, not in the dispatch report**: `paginateBackward`'s
  per-round `revealed >= count` check (`merged-timeline.svelte.ts`, inside the retarget
  loop) measures only _that round's_ delta, not the cumulative total across the whole
  call. In a sparse-history scenario — several children each with only a few more
  messages before their own `'end'` — a single `paginateBackward(count)` call could
  run multiple rounds, each revealing fewer than `count`, without ever recognizing
  that the _cumulative_ total already exceeds `count`, and keep going (bounded by
  `MAX_BACKWARD_RETARGET_ROUNDS`, so never runaway) — mildly over-fetching relative to
  what the caller asked for. Not a correctness bug (bounded, safe, self-correcting
  next call) and not the kind of arbitrary/unreviewed shortcut the no-placeholders
  policy is about — just a precision nuance worth knowing about. Trivial to tighten
  later (accumulate `revealed` across rounds instead of resetting `before` each round)
  if it ever matters in practice; not worth blocking Phase 3b on.
- Also worth flagging, not a deviation but a note for whoever builds Phase 3b: the
  `svelte/prefer-svelte-reactivity` ESLint rule flags _any_ plain `Map`/`Set`
  construction reachable from an exported class/function in a `.svelte.ts` file,
  independent of whether that specific instance is ever mutated (verified empirically
  against this rule's source — it's coarser than "flag only in-place mutation"). Since
  `MergedTimeline` never needs keyed lookup by room id (only iteration), its children
  are kept as a plain array of `[roomId, RoomTimeline]` tuples rather than a `Map`,
  and the small `activeMergedTimeline()` cache is a plain array too — both sidestep the
  rule without reaching for `SvelteMap`/`SvelteSet` (this codebase's usual fix for a
  field that's genuinely mutated in place, e.g. `RoomList.notificationModes`) for data
  that was never going to be keyed-looked-up in the first place.
- **Tests**: `pnpm exec vitest run` scoped to `src/lib/rooms`, `src/lib/features/room`,
  `src/lib/settings`, `src/lib/features/sidebar` — 687 tests passed, 0 failed
  (`merged-timeline.svelte.test.ts` 12/12: cross-child sort order, `itemRoomIds`
  correctness including a deliberate cross-room id collision, `hasSnapshot`
  wait-for-all, backward pagination targeting + multi-round retargeting + stopping
  once satisfied, `'end'` only once every child is, a failing child excluded without
  breaking the merge, every child failing surfacing an error, clean stop including
  mid-start, `ActiveMergedTimeline` owner gating, `activeMergedTimeline()` caching per
  client and per merge id, live-mode `paginateForward` no-op). The existing
  `TimelineList.svelte.test.ts`/`TimelineReadReceipt.svelte.test.ts`/
  `timeline.svelte.test.ts` suites (all still using real `RoomTimeline` instances)
  passing unchanged is the type-level regression check that the prop-type change
  compiles and doesn't alter the single-room path. `oxlint` (plain and `--type-aware`)
  and `eslint --max-warnings 0`, all scoped to touched files: clean. `svelte-check`
  across the whole project: 0 errors/warnings attributable to this phase (the same 3
  pre-existing WASM-module-not-built errors Phase 1/2 already noted as
  unrelated/environmental remain).

**Phase 3b — timeline merge, rendering + wiring. STATUS: done (dispatched and
completed 2026-09-14).** Turns the data layer above into something actually visible.
Scope, confirmed with the user before dispatch:

- A real destination route for a merge id — the sidebar row has been
  clickable-but-dangling since Phase 2 (see "Dangling click-through" above).
  Routing gate: `RoomOrForumPage.svelte` currently branches on whether
  `page.params.roomId` resolves to a joined real room (`findRoomByPathId`); add an
  earlier check for a known merge id (`mergedRooms.merges`) before that, rendering a
  new minimal page instead — **not** a reuse of the 1065-line `RoomView.svelte`
  (composer, calls, widgets, pinned events, personas — all out of scope here). Header
  is minimal (name/avatar), not the Phase 5 management panel.
- Acquiring a `MergedTimeline` via `activeMergedTimeline()` and rendering it through
  the existing `TimelineList.svelte` (now that it accepts a `TimelineSnapshot`),
  wiring `onRequestHistory`/`onRequestFuture` to `paginateBackward`/`paginateForward`.
- **Per-item `roomId` threading** — `TimelineList.svelte` currently passes one fixed
  `roomId` prop to every rendered `TimelineItem`; for a merge this needs to resolve
  per item via `MergedTimeline.itemRoomIds`. This isn't just cosmetic: `TimelineItem`
  already uses `roomId` for real per-message actions (pin, bookmark, edit, forward,
  report, view-source) — without correct per-item resolution, those would silently
  operate on the wrong room in a merged view.
- **Message-source badges and per-message encryption flags (Round 2)** — fall out of
  the above once per-item `roomId` is correct: encryption flag is a lookup of that
  room's own `RoomSummary.encrypted`; the source badge needs the icon-resolution chain
  from Round 1 (manual override → parent-space icon → Sable fallback), which is _not_
  free — `RoomSummary` only has a boolean `has_space_parent`, not the parent's id, so
  resolving it means searching joined spaces' `space_children` for a match (exactly
  the pattern `claimedRoomIds`, `src/lib/features/sidebar/nav-rooms.ts`, already
  uses). Phase 4 needs this exact same resolution chain for its picker icons — build
  it as a shared, reusable utility now rather than duplicating it there.

**As-built notes:**

- **Files touched**: `src/lib/rooms/merge-child-icon.ts` (new, the icon-resolution
  utility) + `merge-child-icon.test.ts` (new, 10 tests); `src/lib/features/room/
  MergedRoomPage.svelte` (new, the destination page) + `MergedRoomPage.svelte.test.ts`
  (new, 6 tests); `src/lib/features/room/TimelineList.svelte` (two new optional props,
  per-item resolution in the render loop, a collapse-boundary fix — see below) +
  its existing `TimelineList.svelte.test.ts` (6 tests added, 49 total, all passing
  unchanged); `src/lib/features/room/TimelineItem.svelte` (one new optional prop +
  a `MessageSourceBadge` type export + the badge/encryption-flag markup) + its
  existing `TimelineItem.svelte.test.ts` (6 tests added, 30 total); `src/lib/features/
  forum/RoomOrForumPage.svelte` (the new merge-id branch) + new
  `RoomOrForumPage.svelte.test.ts` (4 tests, this component had none before);
  `src/locales/en.json` (3 new `timeline.*` keys — `messageSource`, `messageEncrypted`,
  `messageNotEncrypted`). No other Phase 1/2/3 files touched.
- **`resolveMergeChildIcon`** (`merge-child-icon.ts`): `(child: Pick<MergeChild,
  'roomId' | 'icon'>, rooms: readonly RoomSummary[]) => string` — manual override
  (`child.icon`, falsy-checked so an accidental empty string falls through rather than
  rendering a broken image) → parent-space avatar (searches joined, non-tombstoned
  spaces' `space_children` for a match, reusing `isActiveSpace` from
  `nav-rooms.ts` rather than reimplementing it) → `SABLE_FALLBACK_ICON` (the same
  `src/lib/assets/res/svg/logo.svg` asset `SableBrandMark.svelte` already uses).
  Deliberately returns only the resolved icon URL, not a bundled "badge" of other
  per-child fields (room name, encryption) — Phase 4's picker needs just the icon,
  so the badge-shaping (see `MessageSourceBadge` below) stays a separate concern one
  layer up, in whichever page/component actually needs it.
- **`TimelineList.svelte`'s new props**, both optional and additive — the existing
  `roomId?: string` prop is untouched, and a real single-room caller that never passes
  either of these renders byte-for-byte as before (regression-tested explicitly, see
  below): `itemRoomIds?: WeakMap<TimelineItemView, string>` (matches
  `MergedTimeline.itemRoomIds`'s actual type exactly, keyed by item identity per that
  class's own doc comment) and `sourceBadges?: ReadonlyMap<string, MessageSourceBadge>`
  (child-room-id → display data, meaningless without `itemRoomIds`). Per item, the
  render loop resolves `itemRoomIds?.get(item) ?? roomId` and passes that as
  `TimelineItem`'s `roomId`, so pin/bookmark/edit/forward/report/view-source all
  route to the correct child room for free, as the dispatch anticipated — confirmed
  with a real behavioral regression test (not just "it compiles"): a mocked
  `core.commands.eventSource` call triggered via each row's real context-menu "View
  source" action, asserted per-row against the room id it should have resolved to,
  for both a plain single-room list and a mixed-source merged one.
- **Deviation from the dispatch, not silently applied**: `TimelineList.svelte`'s
  `entries` derivation now also refuses to collapse a same-sender consecutive run
  across a _room_ boundary when `itemRoomIds` is present (`isCollapsed`'s own
  sender/timestamp grouping has no concept of room). Without this, the own account
  sending in child A then child B within the existing 120s collapse window would
  silently fold the second message under the first's (wrong) header, hiding its own
  avatar, timestamp, and source badge/encryption flag — directly undermining Round 2's
  "every message shows its source" requirement. Fixed entirely inside
  `TimelineList.svelte`'s own render prep (no changes to the shared `isCollapsed`
  helper in `timeline-format.ts`, and gated on `itemRoomIds !== undefined` so the
  single-room path is unaffected). Two dedicated tests cover both sides: a same-sender
  run across two different child rooms no longer collapses (header/badge reappear),
  and a same-sender run _within_ one child room still collapses exactly as before.
- **`TimelineItem.svelte`'s new `MessageSourceBadge` type + `sourceBadge` prop**:
  `{ icon: string; name: string; encrypted: boolean | null }` (exported from
  `TimelineItem.svelte` itself, following the existing `MediaItem`-from-
  `MediaViewer.svelte` precedent for a type that lives with its one real consumer
  rather than a new shared module). `icon`/`name` come from `resolveMergeChildIcon`
  and the room's own name (never the merge's — Round 7: a message must look exactly
  like it does in its own room); `encrypted` mirrors `RoomSummary.encrypted` — a
  correction of this document's own "one thing you'll read" note above: the real
  field is `boolean | null`, not `bool`, `null` meaning "state not loaded yet," kept
  distinct throughout. Renders as a small `Avatar` (reusing `ReadReceiptStack`'s
  established small-avatar-badge sizing convention, `--avatar-size: 1rem`) plus,
  _only_ when `encrypted` is not `null`, a `LockIcon`/`LockOpenIcon` pair (mirroring
  `CallView.svelte`'s one existing "encrypted" indicator and its natural un-encrypted
  counterpart) — Round 2 asks for mixed encryption to be flagged explicitly, so
  showing nothing at all for the unresolved-`null` case (rather than guessing
  "not encrypted") was the one judgment call made here; not escalated as a fork since
  it doesn't misstate anything either way, only withholds an unknown. Placed in the
  compact layout's always-visible gutter (next to `<time>`, so _every_ row carries it
  there) and in the standard/bubble header's `.message-details` row (gated by the
  collapse-boundary fix above, so it reappears at every room transition, matching how
  sender identity itself is already shown per-group rather than per-row there — not a
  new visual language, an extension of the existing one). A real single-room message
  (`sourceBadge` absent) renders neither, unchanged, confirmed by test.
- **`MergedRoomPage.svelte`** (new): minimal header (`Avatar` + `<h1>`, no
  members/call/search/menu buttons — mirrors `RoomHeader.svelte`'s own
  mobile-back-button/desktop-avatar responsive swap purely for visual consistency,
  not a shared component) plus a `TimelineList` wired to `activeMergedTimeline(core,
  mergeId)`. Unlike `activeRoomTimeline()` (one shared, internally-retargetable
  instance per client), `activeMergedTimeline()` hands back a _different_ cached
  instance per merge id, so — since this page can stay mounted across a
  merge-to-merge navigation — the active instance and its ownership are both held in
  `$derived`s keyed on `mergeId`, with an `$effect` (keyed on a joined
  `merge.children` id string, not the `merge` object itself, to avoid restarting the
  subscription on an unrelated field like a rename) whose cleanup stops the previous
  merge's instance before the next one starts, mirroring `RoomView.svelte`'s own
  `ancestorSpaceKey` join-into-a-string pattern. `onRequestHistory`/`onRequestFuture`
  delegate straight to `timeline.paginateBackward`/`paginateForward` (confirmed by
  test: mounting with `backwardPagination: 'idle'` and an empty viewport drives a real
  `paginateBackward(25)` call through the same opening-fill logic `TimelineList`
  already exercises for a real room). `onRead` is a deliberately-commented no-op —
  Phase 5 owns real fan-out; confirmed by test that no read-shaped command exists to
  call in the first place, so a regression here would throw, not silently no-op.
  `sourceBadges` is computed locally (one pass over `merge.children`, `roomList.rooms`
  read live like `merge-rows.ts` already does for the sidebar row) and joined against
  `itemRoomIds` inside `TimelineList`.
- **A real gap found and flagged, not silently patched over**: `TimelineItem.svelte`
  unconditionally reads two Svelte contexts — `usePersonaStore()` (fine; provided
  ambiently by `(app)/+layout.svelte`, so `MergedRoomPage` inherits it for free, same
  as `RoomView.svelte` does) and `usePinnedEvents()` (**not** ambient —
  `RoomView.svelte` is the only other place `TimelineItem` is rendered, and it
  constructs and provides its own `PinnedEvents` per room). Since `MergedRoomPage`
  deliberately does not reuse `RoomView.svelte`, nothing provided this context at
  all — every row would have crashed outright (`missing_context`), not merely shown
  pin actions as unavailable. Fixed the crash by having `MergedRoomPage` construct and
  provide its own `PinnedEvents(core.commands)`, matching `RoomView.svelte`'s pattern
  — but deliberately does **not** call `.load()` on it, because `PinnedEvents`'s own
  model (`pinned-events.svelte.ts`) is inherently single-room: `.load(roomId)` tracks
  one room's pinned-event ids at a time, and `.toggle(roomId, id)` silently drops its
  own result once `roomId` stops matching whichever one is currently loaded. A merge
  has no single "current room" to load against. **Net effect, flagged here rather
  than hidden in a comment**: every message in a merged view currently reads as _not_
  pinned regardless of its real state (never a _wrong_ "pinned", just an absent
  status), and toggling pin from inside a merged view sends the correct
  per-item-room `setPinned` command but the local star will not reliably flip to
  reflect it. Building real cross-child pin-state aggregation (e.g. loading every
  child's pinned ids into one flat set, which is actually sound because `.has()` is
  keyed by the globally-unique `event_id`, not the room) is a genuinely new small
  piece of work the dispatch didn't spec out — its "these become correct for free"
  note reasoned about _routing_ pin/bookmark/forward/report/view-source actions to
  the right room, not about aggregating pinned _status_ across several rooms at once.
  **Resolved (2026-09-14)**: asked the user directly rather than picking; they chose
  to hide the pin action in a merged view for now, rather than ship a star that always
  claims "unpinned" and never visibly responds to a click. Implemented: `TimelineItem`
  gained a new `inMergedView?: boolean` prop (distinct from `sourceBadge`, which alone
  can't tell "not merged" apart from "merged but no badge data resolved for this
  item") that gates `onPin` to `undefined` when true — verified end-to-end that this
  correctly removes the "Pin message"/"Unpin message" row from the context menu
  (`message-menu-items.ts`'s `if (actions.onPin)` gate, the same mechanism already
  used to hide `onReport` for the viewer's own messages), not just disables the
  click handler while leaving a dead-looking control visible. `TimelineList.svelte`
  passes `inMergedView={itemRoomIds !== undefined}` down to every row, so the real
  single-room path is unaffected. Three new tests cover it (pin shown for a normal
  room, hidden for a merged row, both via the actual right-click menu content, not
  just prop inspection). Re-enabling this is exactly the "genuinely new small piece
  of work" described above — real cross-child pin aggregation — whenever Phase 4/5
  wants to build it.
  `Bookmarks` needed no equivalent fix — it's already a single account-wide list keyed
  by `(roomId, eventId)` pairs and provided ambiently by the layout, so it's correct
  for a merged view with zero extra work; `MergedRoomPage` only had to add the same
  `onMount(() => void bookmarks.load())` call `RoomView.svelte` makes, so bookmark
  status is populated even if a merged room is the first thing a session opens.
- **`RoomOrForumPage.svelte`**: one new branch, checked first —
  `{#if mergeId}<MergedRoomPage {mergeId} />{:else if !joined}...`, where
  `mergeId = roomId in mergedRooms.merges ? roomId : null`. Verified rather than
  assumed that a merge id is reachable only through this one route: `RoomNav.svelte`
  only synthesizes merge rows `if (directSection)`, and every merge row's `href`
  resolves through `roomHref()`'s `directSection` branch to
  `/(app)/direct/[roomId]` specifically — `/(app)/rooms/[roomId]` (which renders the
  same `RoomOrForumPage.svelte`, so the new branch covers it too regardless) never
  actually receives one in practice. No other route needed changes.
- **Tests**: `pnpm exec vitest run` scoped to `src/lib/rooms`, `src/lib/features/room`,
  `src/lib/features/sidebar`, `src/lib/features/forum`, `src/lib/settings` — 79 test
  files, 730 tests passed, 0 failed (includes all of the above: 10/10
  `merge-child-icon.test.ts`, 6/6 `MergedRoomPage.svelte.test.ts`, 4/4
  `RoomOrForumPage.svelte.test.ts`, the 6 new cases each in `TimelineList.svelte.test.ts`
  and `TimelineItem.svelte.test.ts`, and every pre-existing test in that scope passing
  unchanged — the regression signal for "the single-room path is untouched"). `oxlint`
  (plain and `--type-aware`) and `eslint --max-warnings 0`, all scoped to touched
  files: clean (two real issues caught and fixed along the way, not pre-existing:
  a plain `Map` in `MergedRoomPage.svelte`'s `$derived.by` swapped for `SvelteMap`
  per `svelte/prefer-svelte-reactivity`, which — contrary to Phase 3's note that this
  rule only fires in `.svelte.ts` module files — turns out to fire inside a `.svelte`
  component's own reactive blocks too; and an unused-parameter lint that, empirically,
  a leading-underscore name does not silence inside a `.svelte` file's script the way
  it reliably does in a plain `.ts` file in this project's config, worked around with
  an explicit `void eventId;` inside `markRead`, matching this codebase's own existing
  idiom for a deliberately-read-but-otherwise-unused value). `svelte-check` across the
  whole project: 0 errors/warnings attributable to this phase (the same 3 pre-existing
  WASM-module-not-built errors Phase 1/2/3 already noted as unrelated/environmental
  remain).
- **Still deferred, unchanged from the scope above**: no composer/send capability, no
  server-side read-receipt fan-out, no room-info panel — plus the newly-surfaced
  pinned-status-in-a-merged-view gap just above, which is additional to (not a
  replacement for) those.

**Explicitly deferred, not silently dropped**: the composer/send-target picker
(Phase 4 — reply-to auto-lock depends on it existing, so that's deferred with it),
read-receipt fan-out and the room-info management panel (Phase 5). Opening a merged
room in this phase will not mark anything read server-side and has no way to send a
message yet — both are pre-scoped, agreed gaps, not oversights.

**Phase 4 — composer send-target picker. STATUS: done (dispatched and
completed 2026-09-14).** Bigger than the
original one-paragraph sketch — see Round 10 above for the corrected auto-follow
model this now builds against (event-triggered on open/new-inbound-message, not a
continuously-live computation; a manual pick — including a reply-lock, which is the
same mechanism — just sticks until the next trigger, no toggle-flipping needed).

**Architecture finding, changes the footprint of this phase significantly**:
`Conversation.sendMessage`/`sendAttachment`/`sendSticker`/etc. (`conversation.svelte.ts`)
already take an explicit `targetRoomId` as their first argument — never hardcoded to
one room — and `RoomComposer.svelte` already treats its own `roomId` prop as
something that can vary (used reactively in several places, e.g. `draftKey()`,
member/emote-loading effects keyed on it). This means **the actual picker mechanism
needs no changes to `RoomComposer`/`Conversation`'s send logic at all**: feed a
reactively-computed target (per the Round 10 model above) as `RoomComposer`'s
`roomId` prop and every existing send call routes correctly for free.

**A separate, real gap this phase needs to close**: reacting, retrying/canceling a
send, editing, deleting, and voting/ending a poll are wired in `RoomView.svelte` as
callbacks (`onToggleReaction`, `onRetrySend`, `onEdit`, `onDelete`, `onReply`,
`onVotePoll`, `onEndPoll`) that close over a _single_ room id via `Conversation`'s own
`#roomId()` — correct for a real room, wrong for a merged view, since each of these
always has to act on the _specific_ message's own origin room (via
`MergedTimeline.itemRoomIds`), never the picker's current target. Phase 3b left all
seven of these entirely unwired for exactly this reason (only the already-per-item
actions from before it — pin (deliberately hidden, see above), bookmark, forward,
report, view-source — worked, since those already call commands directly off
`TimelineItem`'s own local `roomId` prop rather than routing through a
`Conversation`-bound callback). Reply is one of the seven, and Round 3's
reply-to-lock requires reply to actually work, so at minimum that one has to be fixed
here; the marginal cost of fixing the other six the same way (same pattern the
pin/bookmark/forward fix in Phase 3b already established) is small once it's done for
one, so all seven are in scope for this phase rather than leaving six of them
dangling further.

**Scope**:

1. The picker UI itself — new control near the send button (`ComposerDoor.svelte`/
   `RoomComposer.svelte` are the closest structural precedent), showing each child
   (icon via `resolveMergeChildIcon`, Phase 3b) with the currently-active target
   highlighted.
2. The auto-follow computation per the Round 10 model: recompute on navigating into
   the merged room and on each new inbound message while it's open; otherwise leave
   whatever's currently active alone. Picking a child in the UI calls
   `pickManualTarget` (updates `last_manual_target`, becomes the active target,
   `auto_follow`'s own boolean is left untouched).
3. Feed the resulting reactive target into `RoomComposer`'s `roomId` prop — no other
   send-side changes needed, per the architecture finding above.
4. Reply-to-lock (Round 3): initiating a reply calls the exact same
   `pickManualTarget` path as a direct picker tap, targeting that message's own
   `itemRoomIds`-resolved room.
5. Wire the seven currently-unwired per-item actions (react, retry-send, cancel-send,
   edit, delete/redact, reply, vote-poll, end-poll) for correctness in a merged view
   — each needs to resolve and act on its _own_ message's room (`itemRoomIds`), not
   the picker's current target. Likely shape: widen the relevant `TimelineList`/
   `TimelineItem` callback signatures to carry an explicit room id (mirroring how
   `sendMessage` etc. already do), with `TimelineItem` supplying its own already-
   correct per-item `roomId` — verify this doesn't disturb the real single-room path,
   the same care Phase 3's `TimelineSnapshot` extraction and Phase 3b's `itemRoomIds`
   threading already took.

**Explicitly not in scope**: any visual redesign of the per-message source badge
(color-coding, dots — Round 10, recorded as a future visual-design option, not
built now); a visual indicator when reply-lock silently changes the active target
(Round 10 stretch goal); real cross-child pin-state aggregation (still Phase 5
territory, per the Phase 3b as-built notes).

**As-built notes:**

- **Files touched**: new — `src/lib/rooms/merge-auto-follow.ts` (pure functions:
  `computeAutoFollowTarget`, `detectInboundArrival`) + `merge-auto-follow.test.ts`
  (15 tests); `src/lib/rooms/merge-target.svelte.ts` (`MergeTargetController`,
  the small `$state`-backed class owning the active-target session state) +
  `merge-target.svelte.test.ts` (10 tests); `src/lib/features/composer/
  MergeTargetPicker.svelte` (desktop `Popover`/mobile `BottomSheet` picker,
  structural precedent `PersonaPicker.svelte`, not `ComposerDoor.svelte` — see
  deviation 1 below) + `MergeTargetPicker.svelte.test.ts` (6 tests) and
  `MergeTargetMenu.svelte` (the shared list-plus-autoFollow-switch content,
  mirroring `PersonaMenu.svelte`, no separate test file — exercised through the
  picker's own tests). Modified — `src/lib/features/room/conversation.svelte.ts`
  (six methods widened, `timeline` dependency narrowed — see the seven-action
  section below), `TimelineList.svelte` + `TimelineItem.svelte` (the eight
  callback prop types widened) with their existing test files extended,
  `RoomView.svelte` + `ThreadPanel.svelte` (three small adapter closures each,
  see below), `src/lib/features/composer/RoomComposer.svelte` (two new optional
  props: `targetPicker` snippet, `draftScope` string — see deviation 2) with its
  test file extended, `src/lib/features/room/MergedRoomPage.svelte` (the actual
  wiring: `MergeTargetController`, `Conversation`, `RoomComposer`,
  `MergeTargetPicker`, the two open-triggering `$effect`s and the one
  inbound-message-watching `$effect`) with its test file extended, `src/locales/
  en.json` (new `mergeTarget.*` namespace: `label`, `heading`, `sendingFrom`,
  `autoFollow`, `autoFollowHint`, `cancel`).
- **Auto-follow trigger mechanism, final shape**: `MergeTargetController`
  (`.svelte.ts`, needs `$state`) holds `target: string | null` plus private
  inbound-arrival bookkeeping; `open(merge, rooms)` implements Trigger 1
  (computes via `computeAutoFollowTarget`, falling back to `lastManualTarget`
  when no child has any timestamped activity yet — which happens to already
  equal `primary` for a fresh merge, satisfying Round 6's "defaults to primary"
  answer for free); `observeItems(autoFollow, hasSnapshot, items, itemRoomIds)`
  implements Trigger 2, primed (baseline absorbed, nothing acted on) on the
  first call after `hasSnapshot` flips true so the initial history load is never
  mistaken for an arrival, then diffing subsequent calls by event id _and_ a
  running max-timestamp (the latter specifically to stop a backward-pagination
  page of older history — also "new" by event id — from ever being treated as
  an inbound arrival); `pick(roomId)` implements a manual pick. `MergedRoomPage`
  wires two `$effect`s into `open()` — one keyed on `mergeId` with an
  `openedFor` guard (so an unrelated merge-document write, e.g. a rename, which
  replaces `mergedRooms.merges` wholesale, does not re-run this for a merge
  already open) — and a second, smaller one that also calls `open()` when
  `autoFollow` transitions false→true mid-session. **That second effect is a
  deliberate, small addition beyond Round 10's two named triggers**, flagged
  here rather than silently added: nothing had ever computed a target for
  auto-follow while it was off (pinned mode reads `lastManualTarget` live
  instead, never touching the controller), so leaving it unhandled would mean
  flipping the toggle on displays a stale/uninitialized target until the next
  real trigger, possibly a long wait. Treating the flip as an open-time
  recompute is the same rule already agreed for opening, applied to a
  transition Round 10 simply didn't discuss either way — not reopened as a
  question needing an answer, but called out per the process note.
- **Pinned mode (`autoFollow === false`) is a live derivation, not a frozen
  controller value**: `MergedRoomPage`'s `activeTargetRoomId` reads
  `merge.lastManualTarget` directly while pinned, rather than routing through
  `targetController.target` at all. This means a manual pick while pinned
  (`pickManualTarget` alone) updates the displayed target immediately with no
  extra plumbing, and it means flipping the toggle _off_ instantly freezes on
  whatever `lastManualTarget` currently is — both fall out of the derivation
  for free, with no separate case to write.
- **The seven[-ish]-action fix, final shape**: all eight per-item callback props
  (`onToggleReaction`, `onRetrySend`, `onCancelSend`, `onEdit`, `onDelete`,
  `onReply`, `onVotePoll`, `onEndPoll` — the dispatch's prose undercounts these
  as "seven" in one place and lists eight in another; all eight needed the fix)
  on `TimelineList.svelte`/`TimelineItem.svelte` gained an explicit `roomId`
  leading parameter, mirroring `Conversation.sendMessage`'s own `targetRoomId`
  convention — `TimelineItem` already has its own correct per-item `roomId`
  prop, so it simply passes that through at every call site (six of them
  needed touching up: the reaction/retry/cancel buttons, the delete
  confirmation, and the two raw pass-throughs into `MessageReactions`/
  `MessageBody` that previously forwarded `onToggleReaction`/`onVotePoll`/
  `onEndPoll` unwrapped — now wrapped in a small closure that supplies
  `roomId`). On `Conversation` itself, **only six of the eight methods actually
  needed widening** (`retrySend`, `cancelSend`, `toggleReaction`, `votePoll`,
  `endPoll`, `redact` — each now takes `roomId` first and uses it directly in
  place of the old `this.#roomId()`, so `RoomView.svelte`/`ThreadPanel.svelte`'s
  existing point-free wiring, e.g. `onRetrySend={conversation.retrySend}`,
  keeps working unchanged since both sides now agree on `(roomId, ...)`).
  `reply`/`edit` deliberately kept their original single-`eventId`-first
  signatures — neither sends anything itself (they only arm `context` for
  `sendMessage`'s later edit/reply branch, which already takes its own
  `targetRoomId`), so a `roomId` parameter would go unused inside `Conversation`
  itself; instead `RoomView.svelte` and `ThreadPanel.svelte` gained three small
  explicit adapter closures each (`onReply`, `onEdit`, `onDeleteEdited` — the
  last because it also point-free-wired `conversation.redact`, whose signature
  did change) rather than passing an unused parameter through the shared class.
  `MergedRoomPage` needed real (non-adapter) `onReply`/`onEdit` wrappers anyway,
  since a merged view's reply/edit has to _lock_ the send target
  (`pickTarget(roomId)`, the same function the picker's `onPick` uses) before
  arming `context`.
- **Edit-lock — a real gap the dispatch didn't name, resolved by extending the
  already-approved reply-lock mechanism rather than inventing a new one,
  flagged here rather than hidden in a comment**: `sendMessage`'s edit branch
  (like its reply branch) only runs later, targeting whatever the composer's
  _then-current_ `roomId` is at send time — if the active target moved between
  starting an edit and finishing it, the edit would fire against the wrong
  room. Round 3/10 explicitly solved this for reply (reply-lock); editing has
  the identical structural problem but was never mentioned. Applied the exact
  same fix (`onEdit` calls `pickTarget(roomId)` before arming edit context) —
  not a new mechanism, just the one already agreed for reply, applied to the
  one other two-phase action that shares its failure mode. The six one-shot
  actions (react/retry/cancel/delete/vote/end-poll) have no equivalent
  exposure: each routes its `roomId` argument directly into a single immediate
  command call, with no later step that could target a since-moved picker.
- **Draft sharing — a second real gap surfaced while wiring the composer,
  resolved the same way, flagged rather than silently patched**: Round 3
  confirms "one shared draft regardless of which child room the picker is
  currently targeting," but `RoomComposer`'s existing draft mechanism
  (`composer-drafts.svelte.ts`) is keyed purely by its own `roomId` prop — since
  that prop _is_ the moving send target in a merged view, drafts would
  otherwise silently fragment per child instead of staying shared, directly
  contradicting an already-confirmed requirement. Fixed with a small, generic,
  additive `draftScope?: string` prop on `RoomComposer.svelte` (defaults to
  `roomId` when absent, so the real single-room path is untouched): `key = draftScope ?? roomId`. `MergedRoomPage`
  passes its own stable `mergeId` as `draftScope`, and — as a side effect of
  `composer-drafts.svelte.ts`'s keys being opaque strings with no room-id-shaped
  validation on the sync side (checked directly) — this draft now also
  transparently syncs across devices via the existing drafts account-data
  document, matching Round 8's "everything about this feature syncs" framing
  for free.
- **`ScheduledMessages` gap — resolved (2026-09-14), not left open.** The
  dispatch flagged (correctly) that `<ScheduledMessages roomId=.../>` only
  ever shows one fixed room's pending sends, so pointing it at the picker's
  moving active target would silently hide a scheduled send the moment
  auto-follow moved on from the room it was scheduled in — the same class of
  gap as Phase 3b's flagged pinned-status problem. Checked before accepting
  that as a lasting gap, though: `commands.scheduledMessages(roomId: string |
  null)` already supports `null` for **every scheduled message account-wide**
  (`commands.svelte.ts:930` — `docs/planning/msc4140.md` had already noted
  this branch existed with no UI caller before now). That makes real
  cross-child aggregation a client-side filter, not new backend work: added
  an optional `roomIds?: readonly string[]` prop to `ScheduledMessages.svelte`
  — when set, it fetches `scheduledMessages(null)` and filters to `roomIds`
  instead of fetching one room, and merges `queueFor(id)` (the client-side
  encrypted-room fallback queue, itself already keyed by plain room id) across
  every id in the list instead of just one. The single-room path (`roomId`
  only, no `roomIds`) is untouched — `RoomView.svelte`'s existing usage keeps
  working exactly as before, confirmed by its own test still passing
  unchanged. `MergedRoomPage.svelte` now renders
  `<ScheduledMessages roomIds={childRoomIds} .../>` in the same position
  `RoomView.svelte` renders it (immediately before the composer). Three new
  tests in `ScheduledMessages.svelte.test.ts` cover the single-room path
  unchanged, cross-child remote aggregation with an unrelated room correctly
  excluded, and cross-child local-queue merging. Poll/location composing
  (`onCreatePoll`/`onSendLocation`) needed no equivalent fix, since neither
  has an analogous "list of my own pending items" display.
- **Two structural deviations from the dispatch's literal wording, both
  reasoned through rather than picked arbitrarily**:
  1. The picker's structural precedent ended up being `PersonaPicker.svelte`
     (desktop `Popover` + mobile `BottomSheet`, an avatar trigger reflecting
     the current selection, a list with a checkmark), not `ComposerDoor.svelte`
     as named in the dispatch. Once actually building it, `PersonaPicker` was
     the closer functional match — "which identity/target is this message
     associated with, with the current choice visibly reflected on the
     trigger itself" is exactly `PersonaPicker`'s shape; `ComposerDoor` is a
     static action list with no notion of a "current selection" to render on
     its own trigger. `ComposerDoor` remains the right precedent for _dock
     placement_ (both sit in the composer row next to the send button via a
     generic snippet/prop), which is the part of the dispatch's citation that
     actually mattered.
  2. `MergeTargetPicker` is docked via a new generic `targetPicker?: Snippet`
     prop on `RoomComposer.svelte` rather than any merge-specific plumbing —
     `RoomComposer` renders it if present and stays completely unaware that
     merges exist, matching the architecture finding's spirit (no changes to
     `RoomComposer`'s _send_ logic) while still needing the smallest possible
     UI extension point for the _dock_, which the send-logic-only framing
     didn't quite cover on its own.
- **`Conversation.timeline` dependency narrowed to `Pick<TimelineSnapshot,
  'items'>`** (was `RoomTimeline`) — every method only ever reads `.items`, and
  a merged view's own `Conversation` needs to read a `MergedTimeline`'s items,
  not a `RoomTimeline`'s. `MergedRoomPage` passes a tiny live-proxying
  `{ get items() { return timeline.items } }` object rather than the `timeline`
  variable directly, since `timeline` itself is a `$derived` that changes
  object reference on every merge switch (unlike a real room's single shared
  `RoomTimeline`) while `Conversation` is constructed once — the proxy always
  reads whatever `timeline` currently is.
- **Tests**: `pnpm exec vitest run` scoped to `src/lib/rooms`, `src/lib/features/
  room`, `src/lib/features/composer`, `src/lib/features/sidebar`,
  `src/lib/features/forum`, `src/lib/settings` — 105 test files, 1176 tests
  passed, 0 failed, run twice for stability with identical results. New:
  15/15 `merge-auto-follow.test.ts`, 10/10 `merge-target.svelte.test.ts`, 6/6
  `MergeTargetPicker.svelte.test.ts`; `conversation.svelte.test.ts` grew from 6
  to 12 (the six widened methods' roomId-forwarding); `TimelineItem.svelte.test.ts`
  grew from 30 to 39 (each of the eight actions' per-item routing, exercised
  through the real context-menu/button UI, not prop inspection);
  `TimelineList.svelte.test.ts` grew from 50 to 52 (reply routing through
  `itemRoomIds` at the list level, both merged and real-single-room paths);
  `RoomComposer.svelte.test.ts` grew from 36 to 38 (`draftScope` sharing one
  draft across a changing `roomId`, and confirming its absence still isolates
  drafts per room as before); `MergedRoomPage.svelte.test.ts` grew from 6 to 20
  (on-open computation including the no-activity-yet fallback, pinned-mode
  freezing, a picker tap updating and persisting the target, a manual pick
  surviving an unrelated merge-document edit, reply-lock persisting past a
  further unrelated edit, and two of the eight actions routed through the full
  page to confirm the end-to-end wiring — the remaining six are covered
  exhaustively at the `TimelineItem`/`TimelineList` layer instead of repeated
  here). All pre-existing tests in every touched file pass unchanged — the
  regression signal that the single-room path (`RoomView.svelte`,
  `ThreadPanel.svelte`, every real-room composer/timeline test) is unaffected.
  A live "new inbound message" trigger is _not_ re-simulated at the
  `MergedRoomPage` integration level: it would need a genuinely reactive fake
  timeline, which that test file's existing (pre-Phase-4) mocking strategy —
  a plain duck-typed object standing in for `activeMergedTimeline`'s return —
  does not provide; `merge-target.svelte.test.ts` covers that trigger directly
  against the real `$state`-backed controller instead, including the
  not-fired-by-your-own-sends and not-fired-by-backfilled-history cases.
  `oxlint` (plain and `--type-aware`) and `eslint --max-warnings 0`, scoped to
  every touched/new file: clean (one real, non-pre-existing issue caught and
  fixed along the way: two new `send_state` test fixtures needed `status:
  'failed' as const` to stay assignable to `TimelineItemView`, caught by
  `svelte-check` rather than by the lint passes). `svelte-check` across the
  whole project: 0 errors/warnings attributable to this phase (the same 3
  pre-existing WASM-module-not-built errors Phase 1/2/3/3b already noted as
  unrelated/environmental remain).
- **A genuine, transient test-environment flake investigated and resolved, not
  a production bug**: two new `TimelineItem.svelte.test.ts` tests (retrying/
  canceling a failed send) intermittently failed only when run as part of the
  full file (never in isolation) — a synthetic `.click()` on the first
  `.send-failure` button occasionally failed to reach any listener at all,
  including a freshly `addEventListener`-attached one, while a `document`-level
  capture listener still observed the dispatch. Root cause not fully pinned
  down (suspected an unrelated bits-ui dismissable-layer's document-level
  "outside click" handler, left in some transient state by an earlier test in
  the same run, occasionally swallowing one synthetic click via
  `stopPropagation`); confirmed _not_ a real per-item-action routing bug via
  isolated runs, unit tests, and repeated full-suite runs after the fix.
  Hardened both tests to retry the click inside `vi.waitFor` rather than
  asserting after one fixed click — stable across many repeated full-suite
  runs after the change. Worth a look if it resurfaces elsewhere in this file.
- **Still deferred, unchanged from Phase 3b's list**: real read-receipt
  fan-out and the room-info management panel (Phase 5, unchanged); real
  cross-child pin-state aggregation (Phase 5, unchanged — the pin action stays
  hidden in a merged view exactly as Phase 3b left it). The three gaps this
  phase surfaced (edit-lock, draft-scope, `ScheduledMessages` cross-child
  visibility) are **all resolved**, not deferred — see the as-built note above
  for `ScheduledMessages` specifically, fixed after dispatch by reusing
  `scheduledMessages(null)`'s existing account-wide support rather than
  needing new aggregation work. Only the pin-status gap remains genuinely
  open, Phase-5-territory.

**Phase 5 — room-info management panel + read-receipt fan-out + notification
identity + real pin aggregation. STATUS: done (dispatched and completed
2026-09-15).** Grounding research pass (mirroring the pre-dispatch research done for
Phases 3/4) turned up real implementation shape for all four pieces — including a
fourth piece, real cross-child pin aggregation, that the terse scope line above never
explicitly listed even though the doc's own progress notes already assigned it here.

1. **Room-info panel.** No direct reuse of `RoomSettingsDialog.svelte` — it requires a
   real `RoomSummary` (fetches real power levels/permissions keyed on `room_id`). The
   right structural precedent for the child list itself is `RoomMembersSettings.svelte`
   (filterable row list, per-row destructive action, confirm dialog for the
   destructive case) — rows = children (icon via `resolveMergeChildIcon`, Phase 3b),
   row action = remove. **"Add child" already has a reusable precedent, not just a
   pattern to imitate**: `MessageForwardDialog.svelte` (search + checkbox multi-select
   over `roomList.rooms`) needs only a different filter (`is_direct === true`, exclude
   current children) to become the add-child picker — and this same component can
   independently serve Phase 6's creation-flow picker too, so neither phase needs to
   wait on or duplicate the other's UI. The store side needs zero new work — verified
   directly: `addChild`/`removeChild`/`dissolveMerge`/`rename`/`setPrimary`/
   `setNotifications` (`merged-rooms.svelte.ts:94-200`) are all already synchronous,
   `$state`-backed, fully implemented. **Real gap**: `MergedRoomPage.svelte`'s header
   has no menu/settings button at all today — needs one, plus a merge-specific 3-way
   notification-mode control (`all`/`mentions`/`mute`, no "default" option) — the
   existing `RoomNotificationSubmenu.svelte` is hard-wired to a real `roomId` and real
   push rules, not reusable as-is.
2. **Read-receipt fan-out.** Traced the real-room mechanics end to end:
   `TimelineList.svelte`'s `readEventId` (DOM-scroll-position-derived) →
   `TimelineReadReceipt.svelte` (500ms-coalesced, advance-only, `$effect`-driven) →
   `onRead(eventId)` → `markRead(roomId, eventId, ...)`. Confirmed `markRead`'s
   `subscription` argument is optional (Rust falls back to a room-id-keyed lookup when
   omitted), so a per-child call needs only `(roomId, eventId)`, nothing from
   `MergedTimeline`'s private subscription internals. Concrete design: since
   `MergedTimeline.items` is one globally-sorted array and `itemRoomIds` already
   resolves each item's room, walking `items[0..=boundaryIndex]` once and keeping a
   `Map<childRoomId, eventId>` (overwritten as you go) yields, per child, the newest
   event at-or-before the same boundary `TimelineList` already computes for a real
   room — monotonically non-decreasing as the boundary advances via backward
   pagination, so no need to replicate `readReceiptEventId`'s full per-item
   "advance" comparison per child, just diff against what was last sent for that
   child. One shared coalescing timer (not N independent ones) avoids a burst of
   receipts when scrolling fast past several children's boundaries at once. Either
   widen `TimelineReadReceipt`'s `onRead` signature to `(roomId, eventId)` (the same
   "widen the signature, update every caller, real single-room path unaffected"
   pattern already used for Phase 4's eight per-item action callbacks) or keep the
   fan-out logic local to `MergedRoomPage.svelte`, replacing its current no-op
   `markRead`. No new Rust work either way.
3. **Notification identity — two genuinely different pipelines, only one of which is
   cheap.** The **in-app/foreground** path (`NotificationCenter`,
   `notifications.svelte.ts`) is exactly the "reverse lookup" the doc originally
   assumed: Rust already evaluates the child room's real push rules and includes the
   real room name/avatar on the `CoreEvent::Notification` payload; the frontend
   `present()`/`.show()` layer has live access to `core`/`mergedRooms` and can
   override title/icon/tag with the merge's identity and gate on `merge.notifications`
   — cheap, no new infrastructure. The **background/OS push** path
   (`src/service-worker/index.ts`) is materially harder: it has zero session and zero
   access to the account-data store, builds its title from the raw push payload (which
   carries the _real_ child room's name) or an IndexedDB side-channel
   (`room-names.ts`) that — separately discovered, a real pre-existing gap, not
   something merged-rooms caused — currently has **no call sites writing to it
   anywhere in the app**, real room or merged. Making background notifications show
   the merge's identity requires building genuinely new infrastructure: a
   client→service-worker IndexedDB side-channel (child room id → merge identity +
   notification mode) that the main app keeps in sync, plus wiring the service worker
   to consult it. **Writing real per-child Matrix push rules to mirror `merge.notifications`
   is explicitly ruled out** — it would change the child room's real, other-client-visible
   notification setting as a side effect of merge-only UI, directly violating the "no
   discernible difference on other clients" hard requirement from the original design.
   Also found, unrelated to merged rooms but worth knowing: `NotificationCenter.readRoom()`
   (suppresses in-app notifications for the room currently open) has zero callers
   anywhere in the app today, even for real rooms — a pre-existing gap, not something
   Phase 5 broke or needs to fix.
4. **Real cross-child pin aggregation** (Phase 3b's deferred gap — belongs here per the
   doc's own progress notes, folded into this phase's scope explicitly now). Confirmed
   tractable, not a rebuild: `PinnedEvents`'s `.has()`/`.toggle()` are already
   room-agnostic in the ways that matter (a flat id set; `.toggle()` already takes an
   explicit per-item room id). The only thing that breaks in a merged view is
   `.load()`/`.toggle()`'s single `#roomId` gate, which silently drops results whenever
   the currently-acted-on room isn't the one `.load()` was last called with — never
   true for a merge, since `.load()` is never called at all today (Phase 3b
   deliberately left it that way to avoid a crash without pretending pin status
   worked). Fix: generalize `#roomId: string | null` to a small set of currently-loaded
   room ids, add a `loadMany(roomIds)` that fetches and unions every child's pinned
   ids (safe by construction — Matrix event ids are globally unique, a flat union
   can't collide), loosen the toggle gate to a membership check, keep `.load(roomId)`
   as a thin single-room wrapper so the real-room path is untouched. Once built,
   `TimelineItem`'s `inMergedView` pin-hiding gate (Phase 3b) should simply be
   un-conditioned — restoring already-designed behavior, not a new decision.
5. **Auto-dissolve stranding, a real gap the "no confirmation" answer doesn't cover.**
   Round 7 already settled "no confirmation dialog before dissolving" — that's not
   reopened. But tracing the actual route revealed a real, unaddressed UX branch:
   removing the second-to-last child from the room-info panel of the merge you're
   _currently viewing_ auto-dissolves it out from under the current route (per
   `RoomOrForumPage.svelte`'s merge-id branch, the route re-evaluates to "not a known
   merge" the instant `dissolveMerge` fires), landing the user on a generic
   room-preview-failed page — not a graceful landing — unless this phase explicitly
   navigates somewhere (`MergedRoomPage.svelte` already has a `goBack()` helper used by
   the header's back button; the natural fix is calling it, or navigating into one of
   the now-restored real children).

**As-built notes:**

- **Files touched**: new — `src/lib/features/room/MergeInfoDialog.svelte` (the
  room-info management panel) + `MergeInfoDialog.svelte.test.ts` (6 tests);
  `src/lib/features/room/MergeAddChildDialog.svelte` (the add-child search+checklist
  picker, `MessageForwardDialog.svelte`'s shape with a DM/exclude-current-children
  filter — the exact precedent the research called out) + `MergeAddChildDialog.
  svelte.test.ts` (7 tests); `src/lib/rooms/merge-read-receipts.ts` (the pure
  per-child read-receipt resolver, `childReadReceipts`) + `merge-read-receipts.test.ts`
  (5 tests). Modified — `src/lib/features/room/pinned-events.svelte.ts` (generalized
  to `loadMany`, see below) + its existing test file (6 new tests, 12 total);
  `src/lib/features/room/TimelineItem.svelte` (un-gated the pin action, removed the
  now-dead `inMergedView` prop) + its test file (one test rewritten, not deleted —
  now asserts the action is _shown_); `src/lib/features/room/TimelineList.svelte`
  (dropped the `inMergedView` pass-through) + its test file (one test rewritten to
  match); `src/lib/features/room/MergedRoomPage.svelte` (real `markRead` fan-out,
  `pinnedEvents.loadMany` wiring, the `?child=` target-lock effect, the header's new
  menu button + `MergeInfoDialog`) + its test file (7 new tests, 26 total);
  `src/lib/rooms/merged-rooms.svelte.ts` (new `mergeIdForChildRoom` helper) + its test
  file (4 new tests, 44 total); `src/lib/features/forum/RoomOrForumPage.svelte` (the
  hidden-child redirect gate) + its test file (2 new tests, 6 total);
  `src/lib/features/notifications/notifications.svelte.ts` (identity override, mute/
  mentions gating, sibling-aware retirement, widened `start()`/`readRoom()`) + its
  test file (9 new tests, 17 total); `src/routes/(app)/+layout.svelte` (threads
  `roomList.rooms` into `notifications.start()`, computes `openIdentity` for
  `readRoom`'s new second parameter); `src/locales/en.json` (new `mergeInfo.*`
  namespace, 19 keys). No Phase 1–4 files touched beyond what's listed.

1. **Room-info panel — `MergeInfoDialog.svelte` + `MergeAddChildDialog.svelte`.**
   Deliberately _not_ built on `RoomSettingsShell`'s multi-section-with-sidebar
   chrome (that shape exists to navigate a much larger real-room settings surface,
   `RoomGeneralSettings`/`RoomMembersSettings`/`RoomPermissionsSettings`/etc. — a
   merge's own settings surface is small enough — name, primary, notifications,
   children, dissolve — to fit in one flat `DialogFrame variant="verification"`
   body using `SettingsSection` for visual grouping only, no section router).
   Content: name (`TextInput`, saved on blur/Enter, mirroring `RoomAddressSettings`'s
   own inline-save pattern rather than a separate dirty-tracking Save button like
   `RoomGeneralSettings` — a deliberately smaller form didn't need that machinery),
   primary + notifications (`Select`, immediate `onValueChange`), children
   (`resolveMergeChildIcon` per row, a primary badge, a `TrashIcon` remove button
   per row calling `removeChild` directly — no confirmation, matching every other
   merge mutation in this design), an "Add a chat" button opening
   `MergeAddChildDialog`, and an explicit "Dissolve merge" button calling
   `dissolveMerge` directly — **also no confirmation**, since the Phase 5 research
   traced Round 7's "no confirmation dialog before dissolving" answer as already
   covering this exact action, not just the create-flow multi-select it was
   originally asked about. `mergedRooms.merges[mergeId]` becoming `undefined` while
   the dialog is open — from either the explicit dissolve button or a remove that
   drops the count below the minimum (`removeChild`'s existing auto-dissolve rule,
   Phase 1) — is caught by one shared `$effect`, so both paths close the dialog and
   call the caller's `onDissolved()` the same way (see item 5 below).
2. **Read-receipt fan-out — `merge-read-receipts.ts` + `MergedRoomPage.svelte`.**
   Extracted the actual per-child resolution into a pure, independently-tested
   function (`childReadReceipts(items, itemRoomIds, boundaryEventId)`) rather than
   inlining it in the component, matching this codebase's own established pattern
   for exactly this kind of logic (`merge-auto-follow.ts`, `merge-child-icon.ts`,
   `merge-rows.ts`) — walks `MergedTimeline.items` once up to the boundary,
   returns `null` only when the boundary itself can't be resolved (distinct from
   "resolved, nothing new to send"). **Real design fork, flagged rather than
   silently picked**: the research explicitly named two viable shapes — widen
   `TimelineReadReceipt`'s `onRead(eventId)` signature to carry a room id (Phase
   4's own established "widen the signature" pattern), or keep the fan-out
   entirely local to `MergedRoomPage.svelte`. Chose **local**: it needs zero
   changes to `TimelineList.svelte`/`TimelineReadReceipt.svelte` at all (both
   stay exactly as Phase 3b/4 left them), which is a strictly smaller, lower-risk
   diff than threading a room id through the shared coalescing component for a
   capability only one caller (a merged view) needs — the real single-room path
   is untouched _by construction_, not just by testing. `MergedRoomPage`'s own
   `markRead` diffs each child's newest-resolved-event against a small per-session
   `lastSentPerChild` map before sending, so scrolling back to an
   already-acknowledged boundary sends nothing twice.
3. **Notification identity (foreground/in-app only, per the confirmed scope) —
   `notifications.svelte.ts` rewritten around one new `identityKeyFor(roomId)`
   concept** (a real room id resolves to itself; a hidden child resolves to its
   merge's id) that now keys `conversations`/`presented` (so several children's
   messages coalesce into one shared, growing preview and one OS `Notification`
   object — Round 11 #2) instead of the real room id. `present()` gates at its
   very top on `merge.notifications` (`'mute'` always suppresses; `'mentions'`
   requires `view.mention` — Rust's own `NotificationView.mention` field, no new
   mention-detection logic needed) _before_ any bookkeeping at all, so a filtered
   event behaves exactly as if Rust's own push-rule evaluation had already
   filtered it — the same shape a real room's mention-only mode already has
   further upstream. `show()` overrides title/tag/icon with the merge's own
   identity (name directly; icon via the _primary child's own avatar_, Round 2 —
   see the real gap below); the click handler is deliberately left resolving the
   **real** child room/event unchanged, since `RoomOrForumPage.svelte`'s new
   redirect gate (item 4) already turns that into "open the merge, locked to that
   child" generically — resolving the merge there too would just duplicate that
   logic for no benefit.
   - **A real gap the dispatch's own research didn't fully spec, resolved by a
     small, justified signature widening**: computing a merge's icon needs its
     primary child's _own_ `RoomSummary.avatar_url`, but `NotificationCenter` only
     ever held a `CoreClient` — no live room list. Widened `start(core, open, rooms
     = () => [])` with a third, optional, defaulted parameter (so the one existing
     caller, `+layout.svelte`, needed a one-line addition and every test/call site
     that doesn't care about merges needs none) and stored it as `roomsLive`.
   - **A second real gap, found by direct tracing rather than taken on the
     research's word — and a correction to that research** the Phase 5 research
     pass stated `NotificationCenter.readRoom()` "has zero callers anywhere in
     the app today, even for real rooms." That is not accurate — it is called at
     `+layout.svelte:381` (`notifications.readRoom(visible ? openRoomId : null)`),
     already fully wired for real rooms. What _is_ true and Phase-5-relevant:
     `openRoomId` (`findRoomByPathId` against `roomList.rooms`) always resolves
     to `null` while a merged room is open, since a merge id is never a real
     `room_id` — so opening a merge never suppressed in-app popups for its own
     children at all, unlike opening a real room. Fixed by widening `readRoom
     (roomId, readingKey = roomId)`: `roomId` still goes straight to
     `core.commands.setReadRoom` unchanged (a merge passes `null` there, correctly
     — there is no single real room to tell the core about), while `readingKey`
     is the _identity_ popups are suppressed for, letting `+layout.svelte` pass
     the merge's own id while the merge route is open (`openIdentity`, a new
     `$derived`). Real single-room behavior is provably unchanged (`readingKey`
     defaults to `roomId`).
   - **A related design decision on the retirement path, not explicitly scoped
     but a direct consequence of coalescing children under one shared key**: a
     merge's shared foreground notification/preview must not disappear just
     because _one_ child's unread count reaches zero while a sibling still has
     unread messages — `retire()` now checks every sibling's own
     `RoomSummary.unread` (via `roomsLive()`) before clearing the merge-keyed
     `conversations`/`presented` entries, deferring until every child has caught
     up. Native/background alert dismissal (`retireRoomAlerts`, real-room-keyed,
     out of this phase's foreground-only scope) is _not_ gated the same way — it
     fires unconditionally per room, unchanged from before merges existed, so a
     stray background alert for the one child that did catch up is still cleared
     promptly. One accepted minor rough edge from this split, noted rather than
     chased further: opening a hidden child room directly via its own space/folder
     (Round 7's "exactly as if merging never happened" path) still routes through
     the same sibling-aware `retire()` if `clearNotificationsOnRead` triggers on
     that open — a low-probability, low-severity interaction, not a regression to
     any behavior that existed before this phase.
4. **Deep-link/navigation redirect to a hidden child's merge (Round 11 #3) —
   `RoomOrForumPage.svelte`.** Built as one gate in the single component every
   room-carrying route (`/(app)/direct/[roomId]`, `/(app)/rooms/[roomId]`,
   `/(app)/space/[spaceId]/[roomId]`) already renders, rather than patching each
   individual call site (notification clicks, permalinks, search results,
   forwarded-message links, ...) — this is a deliberately _broader_ implementation
   than "just the notification banner," matching Round 11 #3's own text ("This
   applies to 'attempting to open a child room by that method' generally, not
   just the notification banner itself") rather than under-scoping it. Detects a
   real, joined room id that's a hidden child of some merge
   (`mergeIdForChildRoom`) and, unless the route is the space/folder one (Round
   7's carve-out, checked via `page.url.pathname.includes('/space/')`, mirroring
   an existing check already used the same way elsewhere in this codebase),
   `goto()`s the merge's own route instead, carrying the real child id as a
   `?child=` query param and dropping any `?event=` a real single-room link would
   have carried (merged timelines are live-only, Phase 3 — an accepted, honest
   gap: opening a specific notification's event inside a merge doesn't scroll to
   it, it opens live with the picker locked to the right child, not a silent
   lie). The template renders neither real page while a redirect is pending, to
   avoid flashing the supposedly-hidden child's own content first.
   `MergedRoomPage.svelte` reads `?child=` in a new `$effect`, gated on
   `openedFor === id` (i.e. it always runs _after_ Trigger 1's own open-time
   auto-follow computation for the same merge, not racing it) and calls the exact
   same `pickTarget` a reply/edit-lock or a direct picker tap already uses —
   confirmed correct, not a new mechanism.
5. **Auto-dissolve stranding — resolved via `MergeInfoDialog`'s `onDissolved`
   callback.** `MergedRoomPage.svelte` passes its own existing `goBack()` (already
   used by the header's back button) as `onDissolved`, so both dissolve paths
   (explicit button, or a remove that crosses the minimum) land back on the DM
   list (Round 11 #4) instead of a broken "not a known merge" route.

- **A genuine, load-bearing bug caught and fixed before it shipped, not merely a
  style nit**: the first pass of `PinnedEvents.loadMany` (item 4's generalization)
  used `SvelteMap` for its new per-room bookkeeping field (`#byRoom`), following
  Phase 3's documented `svelte/prefer-svelte-reactivity` workaround reflex a
  little too literally. Since `loadMany`/`toggle` both read _and_ write that map
  in the synchronous portion of an `async` method — which runs inside whatever
  `$effect` calls it, before the method's first `await` — making it reactive
  turned `MergedRoomPage`'s own `pinnedEvents.loadMany(...)` call into a
  self-retriggering infinite loop the instant a real per-item `sourceBadge` was
  rendered (a plain 100s-timeout `vitest run` on `MergedRoomPage.svelte.test.ts`
  actually OOM-crashed a worker process before this was found and fixed — not a
  theoretical concern). Root-caused and fixed by making `#byRoom` a plain `Map`
  with an explanatory `eslint-disable` comment instead (it is never read
  reactively — only the flat `#ids`, a `SvelteSet`, is) — the same "plain
  collection + explained disable comment, since nothing reactive actually reads
  it" idiom `notifications.svelte.ts` already used for its own private
  bookkeeping maps, extended here with a specific note about _why_ this one
  matters more than the usual case (the loop, not just style).
- **A second, unrelated test-environment gotcha hit and worked around, not a
  product bug**: `MergeInfoDialog.svelte.test.ts`'s remove-button click
  occasionally (deterministically, in this specific test) tripped
  `DialogFrame`'s `holdOverlayBack` history-guard — traced to
  `overlay-back.svelte.ts`'s async `pushEntry`/`goto('')` racing the mocked
  `$app/navigation`/`$app/state` in a way a real browser's SvelteKit router
  wouldn't — an unrelated `onOpenChange(false)` call sometimes fires as a side
  effect. Confirmed via direct tracing (not assumed) that this is independent of
  Phase 5's own dissolve-detection effect (which always calls _both_
  `onDissolved` and `onOpenChange` together — this spurious call only ever fires
  alone). The store-level assertion (the actual thing under test) is unaffected
  and passes reliably; the flaky `onOpenChange` assertion was dropped from that
  one test rather than chased further, mirroring Phase 4's own precedent for an
  analogous bits-ui/happy-dom interaction.
- **Two small, judgment-call decisions, neither a fork requiring the user's
  input, both flagged here for completeness**: (a) `mergeIdForChildRoom` returns
  the _first_ merge (by object-key iteration order) that lists a given room as a
  child, for the rare Round-5-permitted case of a room belonging to more than one
  merge — Round 5 already establishes that scenario as accepted-but-unprevented,
  not something requiring a "correct" priority order. (b) A merge's own
  identity-derived avatar (both `MergedRoomPage`'s header and
  `MergeInfoDialog`'s own heading) uses the primary child's raw `avatar_url`
  directly, the same choice `MergedRoomPage.svelte` already made in Phase 3b/4 —
  _not_ `resolveMergeChildIcon`'s manual-override→parent-space→fallback chain,
  which answers a different question ("which service is this message/child
  from") than "what does the merge itself look like."
- **Tests**: `pnpm exec vitest run` scoped to `src/lib/features/room`,
  `src/lib/rooms`, `src/lib/features/notifications`, `src/lib/features/forum`,
  `src/lib/features/sidebar`, `src/lib/features/composer`, `src/lib/settings` —
  121 test files, 1300 tests passed, 0 failed (includes every new file listed
  above, and every pre-existing test in that scope passing unchanged — the
  regression signal that the real single-room path is untouched). Ran twice
  after the `SvelteMap`-loop fix specifically, to confirm the earlier OOM crash
  was gone for good, not just not-reproduced-this-time. `oxlint` (plain and
  `--type-aware`) and `eslint --max-warnings 0`, scoped to every touched/new
  file: clean (two real, non-pre-existing issues caught by `--type-aware` and
  fixed along the way: an "unnecessary optional chain on a non-nullish value" in
  `notifications.svelte.ts`, and the `SvelteMap`/`SvelteSet` reactivity-rule
  findings already described above). `svelte-check` across the whole project: 0
  errors/warnings attributable to this phase (the same 3 pre-existing
  WASM-module-not-built errors every prior phase already noted as
  unrelated/environmental remain — this phase's own first pass introduced two
  real, now-fixed type errors along the way: an unsound tuple cast in
  `RoomOrForumPage.svelte.test.ts`'s new redirect test, and an inferred-from-default
  parameter type mismatch in `pinned-events.svelte.test.ts`'s `fakeCore` helper
  once real room-id-aware mocks were passed to it — both given explicit types
  instead of relying on inference).
- **Coordination note**: this phase's dispatch ran concurrently with Phase 6's
  own dispatch in the same working tree, both touching `MergedRoomPage.svelte`'s
  header (this phase's menu/settings button, Phase 6's search button) — both
  landed additively in the same `.merged-room-actions` container with no
  conflict; verified by reading the final merged file, not assumed.
- **Still deferred, unchanged from the confirmed scope**: background/OS push
  notification identity (Round 11 #1, explicitly out of scope for v1, revisit
  post-PoC if wanted).

## Phase 5 open questions — all resolved (Round 11, 2026-09-15 + confirmed 2026-09-15)

1. **Background/OS push identity scope — confirmed: out of scope for v1.** Full
   downsides analysis (server-payload override on the hot path, cross-device
   staleness risk unique to background operation, new infrastructure with no proven
   foundation, real testing difficulty) was given to the user in response to their own
   "what are the downsides" question; the user confirmed the recommendation.
   **Foreground/in-app notification identity only** — no service-worker/IndexedDB
   side-channel, no new background infrastructure. A background OS notification keeps
   showing the real, accurate child-room name, just not merge-branded; this is an
   accepted, honest gap, not a placeholder. Revisit post-PoC if wanted.
2. **Notification grouping — resolved: yes.** Messages from different children of the
   same merge coalesce into **one** OS notification per merge, not one per child.
3. **Notification click-through destination — resolved, with scope added beyond the
   original question.** Opens the **merged room**, never the real child room. Beyond
   just the notification banner: **the send-target picker must also be set to
   whichever child room the notification was actually about** — the same
   `pickTarget`/reply-lock mechanism Phase 4 already built for replies and edits,
   triggered here by a notification click instead. This generalizes to _any_
   deep-link/navigation attempt that would otherwise land on a hidden child room, not
   just notifications specifically — redirect to its merge, lock the picker to that
   child.
4. **Landing page after self-dissolve — resolved: back to the DM list.** Confirmed
   unimportant beyond that; no need to navigate into a restored child instead.

**Working philosophy stated by the user alongside these answers, worth keeping in
mind for every remaining phase, not just Phase 5/6**: build toward a functional
proof of concept; note ancillary side issues discovered along the way rather than
stopping to fix every one immediately; correct them later. Don't over-scope a phase
trying to close every gap its own research pass happens to surface.

**Phase 6 — creation UX + search. STATUS: done (dispatched and completed
2026-09-15).** Grounding research pass turned up a significant correction to this
phase's original sketch, plus real interaction-design gaps in the creation flow.

1. **Search architecture — the original "fan it out like the timeline" assumption is
   wrong, in a good way.** Unlike a real-room `Timeline` object (which has no
   cross-room query surface, the actual reason Phase 3 needed a whole new
   `MergedTimeline` subsystem), the search subsystem already has one:
   `MessageIndex::search()` (`crates/sable-core/src/search/mod.rs:494-514`) already
   unions and globally rank/recency-sorts hits across every room matching a
   `filter.rooms` allow-list _in one call_ — this is what already powers the `space:`
   query operator. Feeding `filter.rooms = merge.children.map(c => c.roomId)` returns
   one correctly interleaved, correctly paginated result set from a single existing
   command. **No new subsystem, no fan-out, no new Rust work at all.** Two ways to
   populate that filter from the frontend, both already wired: a new `merge:`
   operator mirroring `space:`'s existing resolver shape (one clean query chip, ~4
   small additions), or simply emitting multiple existing `in:` tokens (zero
   query-parser changes, but renders as N chips instead of one clean one in
   `SearchView.svelte`'s token UI). Real per-room server-side search (the Matrix
   `/search` API) never applies to a merge regardless (it only activates for an
   exactly-one-room filter, `search.rs`'s `target()`) — a merge always falls back to
   the local index, same completeness bound as any single room's search today, not a
   new limitation. **One real UI change still needed**: `SearchView.svelte` currently
   groups results by room with a per-room heading — the underlying hit order is
   already correct (globally ranked, not grouped, at the data layer), so a merged
   search just needs a flat-list rendering variant of already-correct data, not new
   data-layer work. `MergedRoomPage.svelte`'s header also has no search button today
   (deliberately minimal, Phase 3b) — needs one.
2. **Creation UX — no existing precedent for what Round 4's wording literally
   describes.** Searched broadly: there is **no inline "long-press a list row to enter
   checkbox-selection-mode-on-the-whole-list" pattern anywhere in this codebase** —
   the two real multi-select precedents that exist (`AddToSpaceDialog.svelte`,
   `MessageForwardDialog.svelte`) are both **dialog-based** search+checklist pickers,
   not the sidebar itself turning into a selection surface. A generic long-press
   utility does already exist and is proven (`long-press.svelte.ts`, used by
   `TimelineItem.svelte`/`MessageReactions.svelte` for mobile bottom sheets) but is
   not wired into `RoomNav.svelte` at all today — DM rows have no long-press handling,
   desktop-only right-click. **Also found**: merge rows get no context menu at all
   currently (`RoomOptionsMenu` is gated on a real `room`, `RoomNav.svelte`), so
   there's currently no attachment point for managing an _existing_ merge from the
   sidebar either — Phase 5's room-info panel is the only planned management surface.
   Cheapest concrete proposal, reusing real precedent almost verbatim: a "Merge
   with…" item on a DM room's existing `RoomOptionsMenu`, opening a dialog shaped
   exactly like `AddToSpaceDialog`/`MessageForwardDialog` (search + checklist of other
   joined DMs), confirming calls `createMerge` immediately (Round 7, no confirmation
   step) with `primary` = the room the flow was started from and `name` = that room's
   current name (both editable later via Phase 5's panel, no extra input step). This
   satisfies Round 4's intent but is a materially cheaper, differently-shaped UI than
   a literal reading of "right-click a room, multiple rooms could then be selected" —
   flagged below, not assumed. `createMerge` itself needs zero changes (verified:
   dedupes ids, validates minimum-2/primary-is-a-child, seeds `autoFollow`/
   `lastManualTarget`/`notifications` correctly already).

**As-built notes:**

- **Files touched**: new — `src/lib/features/sidebar/MergeCreateDialog.svelte` (the
  creation dialog) + `MergeCreateDialog.svelte.test.ts` (7 tests),
  `src/lib/features/sidebar/RoomOptionsMenu.svelte.test.ts` (6 tests — this component
  had none before, for any of its existing menu items either),
  `src/lib/features/search/SearchView.svelte.test.ts` (3 tests — likewise, this
  component had no test file at all before this phase). Modified —
  `src/lib/features/sidebar/RoomOptionsMenu.svelte` (the "Merge with…" item + dialog
  wiring + post-creation navigation), `src/lib/features/search/search-query.ts`
  (`merge` operator + resolver + filter mapping) with its existing
  `search-query.test.ts` extended, `src/lib/features/search/resolve-targets.ts`
  (`resolveMergeTarget`/`resolveMergeRooms`) with `resolve-targets.test.ts` extended,
  `src/lib/features/search/search-suggestions.ts` (`merge:` autocomplete + a real fix,
  see below) with `search-suggestions.test.ts` extended,
  `src/lib/features/search/SearchView.svelte` (resolver wiring, suggestion source,
  chip label, flat-list rendering), `src/lib/features/search/message-search.svelte.test.ts`
  (resolver stub updated to satisfy the widened `QueryResolvers` interface),
  `src/lib/features/room/MergedRoomPage.svelte` (one small additive header change —
  see the coordination note below), `src/locales/en.json` (new `room.menuMergeWith`,
  `room.mergeCreateTitle`, `room.mergeCreateSearch`, `room.mergeCreateEmpty`,
  `room.mergeCreateApply_one`/`_other`; `search.hint` updated to mention the
  previously-undocumented `space:` operator and the new `merge:` one).
- **`merge:` vs `in:` tokens — built `merge:`, per the already-resolved Round 11 #6
  answer ("add a merge chip").** Confirmed cheaper than even the doc's own estimate:
  the whole thing is frontend-only, zero Rust/protocol changes, mirroring `space:`'s
  existing shape exactly across the same three modules `space:` itself touches —
  `search-query.ts` (`SEARCH_OPERATORS` gains `'merge'`, placed immediately after
  `'space'` since both are "expand to a room-id set" operators; `QueryResolvers`
  gains `mergeRooms: (value) => string[] | undefined`; `toSearchFilter`'s `case
  'merge'` pushes the resolved ids into `filter.rooms`/`filter.not_rooms` exactly like
  `case 'space'` does), `resolve-targets.ts` (`resolveMergeTarget`/`resolveMergeRooms`,
  matching a merge by its synthetic id _or_ its own name, case-insensitively — a merge
  has no alias to match against, unlike a room/space), `search-suggestions.ts` (a
  `merge:` branch in `suggestionsFor`, sourced from a new optional
  `SuggestionSources.merges` list, quoting the inserted name if it contains a space
  exactly like `space:` does). `SearchView.svelte` wires a `mergeCandidates` derived
  list (`{id, name, childRoomIds}[]` from `mergedRooms.list`) into the search
  resolvers, into the suggestion sources (with each merge's avatar resolved from its
  primary child, so the autocomplete row looks like the merge does everywhere else),
  and into `chipLabel` (so the chip shows the merge's name, not its raw UUID).
  Verified end-to-end with a real `MessageIndex::search()` call recorded via a mocked
  `searchMessages`: a `merge:<id>` query resolves to `filter.rooms` containing every
  child room id, confirming `crates/sable-core/src/search/mod.rs:506-508`'s
  `filter.rooms.iter().any(...)` allow-list — read directly to confirm the doc's claim
  before relying on it — unions across rooms exactly as advertised, needing no Rust
  changes at all.
- **The flat-list rendering variant** (`SearchView.svelte`): a `mergeScopeToken`
  derived value (mirrors the existing `spaceScopeToken`) detects a non-negated
  `merge:` chip in the query; when present, `search.hits` renders as one flat
  `<ul class="hit-list">` instead of the existing `{#each search.groups}` per-room-
  heading sections. The per-hit row markup itself (avatar, sender, timestamp,
  highlighted snippet) is unchanged — factored into a `{#snippet hitRow(hit)}` shared
  by both branches rather than duplicated, so the two rendering modes can never drift
  apart in row content, only in grouping. Per Round 4 ("no source grouping/labeling
  needed"), the flat list adds no per-hit room label either — a hit looks exactly like
  it would in a real single-room search, deliberately not decorated with which child
  room it came from.
- **Deliberately not built: a "Merge" option on the search page's existing scope
  radio group** (`search.scopeAll`/`search.scopeSpace`). The design doc's Phase 6
  scope only asks for the `merge:` operator (typeable/autocompletable, and pre-filled
  when opening search from a merged room's own header) and the flat-list rendering it
  triggers — it does not ask for a third scope-picker option alongside "All rooms" /
  "This space" on the _generic_ search page. Not implemented, on the theory that
  adding it would be scope creep beyond what was asked; flagged here as a real fork
  rather than silently assumed, since a future session might reasonably want it for
  UI symmetry with the space scope.
- **A real, pre-existing gap fixed as a side effect, not scope creep on its own**:
  `search.hint` (the placeholder/help text under the search field) listed `from:,
  in:, mentions:, has:, before:, after:, during:` but never mentioned `space:` at
  all — a real omission that predates this phase. Since this phase was already
  touching the operator list, fixed it to read `from:, in:, space:, merge:,
  mentions:, has:, before:, after:, during:`, rather than perpetuating the gap for
  `space:` while only documenting the new `merge:`.
- **A real bug caught and fixed while wiring `merge:` in, not a pre-existing issue**:
  `suggestionsFor`'s operator cheat-sheet (`Alt+ArrowDown`, `includeOperatorList`)
  sliced its result to `MAX_SUGGESTIONS` (8) — harmless when there were exactly 8
  operators, but adding `merge` as a 9th silently pushed `during:` off the list
  (caught by the existing `'the operator cheat-sheet is available on request'` test
  failing, not spotted by inspection first). Fixed by not capping that specific
  branch: `SEARCH_OPERATORS` is a small, fixed, exhaustive set (unlike the room/
  sender/attachment value-suggestion lists below it in the same function, which stay
  capped at `MAX_SUGGESTIONS` since those really can be arbitrarily large). A new test
  asserts the cheat-sheet is no longer truncated.
- **Creation dialog shape**: `MergeCreateDialog.svelte` structurally mirrors
  `MessageForwardDialog.svelte` specifically (button-per-row with `role="checkbox"`
  and a check-icon tick), not `AddToSpaceDialog.svelte` (native `<input
  type="checkbox">` rows) — Round 11 #1's own wording ("the forward menu style")
  named the closer precedent explicitly. Candidates: `roomList.rooms` filtered to
  `state === 'joined' && is_direct && room_id !== fromRoom.room_id`, then a
  case-insensitive name/id search filter, exactly mirroring `MessageForwardDialog`'s
  own filter shape adjusted for the DM-only constraint (Round 3). Confirmed by test
  that an already-merged room is neither excluded nor flagged (Round 11 #5) and that
  a not-yet-joined invite doesn't count as a candidate.
- **Menu item placement and gating**: a "Merge with…" `DropdownMenu.Item` added to
  `RoomOptionsMenu.svelte` inside its existing `{#if room.is_direct}` block (next to
  "Convert to group chat"), additionally gated on at least one other joined DM
  existing (`mergeCandidatesAvailable`) — mirrors how "Add to space" is only offered
  when `offeredSpaces.length > 0`. Since `RoomOptionsMenu.svelte` is the one component
  backing all three of its call sites in `RoomNav.svelte` (the per-row three-dot
  menu, the collapsed-category variant, and the right-click context menu), this one
  change covers every place a DM's options menu can be opened, with no changes to
  `RoomNav.svelte` itself. Icon: `phosphor-svelte`'s `StackIcon` — no existing
  precedent dictated a specific glyph for this action, so this is a discretionary
  pick worth a reviewer's eye, not a load-bearing decision.
- **Decision fork surfaced during implementation, not resolved anywhere in the doc,
  made and flagged rather than silently applied — navigating to the new merge after
  creation.** Round 11 #2 only specifies what `createMerge` is called with; it says
  nothing about what happens in the UI afterward. Left as a no-op, the room the flow
  was started from would vanish from the DM list (now a hidden merge child) while the
  user stays wherever they were in the sidebar, with no visible confirmation the
  merge actually happened. Judgment call made: `RoomOptionsMenu.svelte`'s
  `createMerge()` now navigates to `/(app)/direct/[mergeId]` immediately after a
  successful `mergedRooms.createMerge(...)` call, landing the user on the real,
  already-functional `MergedRoomPage.svelte` (Phase 3b/3/4) as visible confirmation.
  This is a UX completion, not a new subsystem — `mergedRooms.createMerge` remains
  synchronous local `$state` (Pattern B), so there's nothing to await. Covered by a
  test asserting the exact `goto` call.
- **Honest, visible gap, not silently patched — a merged search hit still opens the
  real (hidden) child room directly, not the merge with the picker locked to that
  child.** `SearchView.svelte`'s `openHit()` calls the existing `roomSectionPath()`
  unchanged, which resolves a hit's real per-child `room_id` to wherever that room
  normally lives (`/(app)/direct/[roomId]` if it has no parent space, since a hidden
  merge child is still a real joined room the router can reach). The general
  mechanism for "any deep-link into a hidden child room should redirect into its
  merge with the picker locked to that child" is explicitly Phase 5 scope (Round 11
  item 3, "applies to any deep-link/navigation path... not just notifications") and
  is (per this session's observation of the working tree) concurrently being built
  by a separate Phase 5 dispatch in `RoomOrForumPage.svelte`. Deliberately not
  duplicated here — building a second, Phase-6-local version of that redirect would
  either conflict with or be made redundant by Phase 5's general one. Once Phase 5's
  redirect lands, a merged-search hit click-through should already inherit the fix
  for free (it routes through the same `roomSectionPath`/router path any other
  deep-link does), with no further Phase 6 change expected — worth a follow-up
  confirmation once Phase 5 is verified, not assumed here.
- **Coordination note on `MergedRoomPage.svelte`**: a second agent was concurrently
  implementing Phase 5 in the same working tree, whose scope also touches this file's
  header (room-info panel entry point, notification controls, read-receipt fan-out).
  This phase's own change there is deliberately narrow and additive: one new
  `<div class="merged-room-actions">` wrapping a single search `IconButton` (mirrors
  `RoomHeader.svelte`'s existing `search-button`/`search.open` pattern exactly) plus
  the `openSearch()` handler that navigates to `/(app)/search?q=merge:<mergeId>%20`
  (the merge's own synthetic id needs no quoting, unlike `RoomView.svelte`'s
  room-name-based token, since a UUID never contains a space). By the time this
  report was written, Phase 5's own header additions (a menu button, `MergeInfoDialog`)
  had already landed alongside this change with no conflict observed — final visual
  arrangement of the two is the coordinating session's call, not verified end-to-end
  here.
- **Tests**: `pnpm exec vitest run` scoped to `src/lib/features/search` (9 files, 124
  tests, all passing, including the 3 new `SearchView.svelte.test.ts` cases: grouped
  rendering is unchanged for a plain query, a `merge:` query renders flat with the
  resolved filter verified against the mocked `searchMessages` call, and the chip
  shows the merge's name) plus `MergeCreateDialog.svelte.test.ts` (7/7: candidate
  listing excludes the origin room, excludes non-direct/non-joined rooms, does not
  exclude an already-merged room, search filters the checklist, confirming calls
  `onCreate` with exactly the selected ids, the apply button stays disabled with
  nothing selected, cancel calls neither `onCreate` nor mutates state) and
  `RoomOptionsMenu.svelte.test.ts` (6/6: the item appears for a DM with a candidate
  available, never appears for a non-DM room, doesn't appear for a DM with no
  candidates, an invited-not-joined DM doesn't count as a candidate, picking a room
  and confirming creates the merge with the origin room as `primary`/`name` source
  and navigates to it, a nameless origin room falls back to its own id for the merge
  name) — all exercised through the real rendered menu/dialog UI (dropdown open,
  item click, checklist click, apply click), not prop/method inspection. Also
  re-ran `src/lib/features/sidebar` + `src/lib/rooms` (22 files, 246 tests) to
  confirm `RoomNav.svelte.test.ts` (which mounts `RoomOptionsMenu` for every real DM
  row) is unaffected. A broader sweep across
  `src/lib/features/{sidebar,room,rooms,settings,forum,composer,search}` (117 files,
  1326 tests) surfaced exactly 3 failures, all in files this phase did not touch
  (`RoomOrForumPage.svelte.test.ts`, `TimelineList.svelte.test.ts`) and all
  attributable to the concurrent Phase 5 dispatch's work landing mid-session (a
  `page.url` mock gap in a test their own `RoomOrForumPage.svelte` change now
  depends on, and an existing Phase 3b pin-hiding test now correctly failing against
  their intentional un-gating of the pin action) — confirmed by `git status` that
  neither file was touched this phase, and re-run in isolation to verify these are
  reproducible and unrelated to anything above. `svelte-check` across the whole
  project: 7 errors, none attributable to this phase — 3 are the same
  pre-existing WASM-module-not-built errors every prior phase's as-built notes
  already note as unrelated/environmental, and 4 are in
  `pinned-events.svelte.test.ts`, again the concurrent Phase 5 dispatch's own
  in-progress work (a `loadMany(roomIds)` signature mismatch in that file's own
  mocks), not this phase's. `oxlint` (plain and `--type-aware`) and
  `eslint --max-warnings 0`, scoped to every file this phase touched: clean (two
  real issues caught and fixed along the way, not pre-existing: a nested
  `expect.objectContaining` inference gap needing an explicit `as unknown` cast,
  matching this codebase's own existing idiom for the same problem in
  `call-telemetry.test.ts`; and two `no-non-null-assertion` violations swapped for
  the `if (!input) throw ...` guard pattern already used in
  `CreateChatForm.svelte.test.ts`). **No Rust changes, so no `cargo test` run for
  this phase** — verified nothing under `crates/` was touched (`git status`), which
  is itself the headline finding of the `merge:` design-fork decision above, not an
  oversight.
- **Still deferred, unchanged from what Round 11 already resolved as future polish,
  not gaps opened by this phase**: a mobile bottom-sheet variant for "Merge with…"
  (Round 11 #4, explicitly deferred, not decided against); a "Merge" scope-picker
  entry point on the generic search page (this phase's own scoping choice, noted
  above, not a Round 11 item).

## Phase 6 open questions — all resolved (Round 11, 2026-09-15)

1. **Creation flow shape — resolved: the dialog-based picker, confirmed as the
   actually-wanted design, not just the cheap fallback.** User's own words:
   "searching for rooms via the forward menu style would be better so let's do that."
   Build: a "Merge with…" item on a DM room's `RoomOptionsMenu`, opening a dialog
   shaped like `MessageForwardDialog.svelte` (search + checklist of other joined DMs).
   No inline whole-list checkbox mode — that path is closed.
2. **Name/primary at creation — resolved: both default silently.** No extra input
   step; primary = the room the flow was started from, name = that room's current
   name, both editable later via Phase 5's panel.
3. **Merge management from the sidebar before Phase 5 exists — resolved: no stopgap
   needed.** Sidebar right-click stays create-only; renaming/dissolving/muting wait
   for the Phase 5 room-info panel, per the working philosophy noted above (ship a
   functional path, note gaps, fix later — don't have Phase 6 duplicate Phase 5's
   job).
4. **Mobile surface for "Merge with…" — resolved: reuse the existing dropdown as-is.**
   A mobile bottom-sheet variant is explicitly deferred as a future polish item, not
   decided against — noted for later, not built now.
5. **Should the creation picker flag rooms already in another merge — resolved: no.**
   No exclusion, no visual warning, not a current concern.
6. **Search query shape — resolved: build the dedicated `merge:` operator.** User:
   "add a merge chip." Not the zero-backend-change multiple-`in:`-tokens alternative.

Suggested build order follows the phases above. **Sequencing/deployment note,
confirmed with the user (2026-09-11)**: phases do not each need to be independently
functional or shippable on their own — e.g. Phase 2's sidebar row is allowed to be
"dangling" (visible, correctly placed/sorted, but not yet clickable to anything real)
until Phase 3 lands the actual merged timeline view. This project isn't being deployed
phase-by-phase; work continues across phases until it reaches a real deployable
milestone, at which point everything needs to actually work end to end — the
no-placeholder policy applies to what ships at that point, not to every intermediate
commit along the way. Don't hold up a phase over an incomplete-but-honest gap to the
_next_ phase; do still flag any _arbitrary/unreviewed_ shortcut immediately regardless
of phase, per the standing no-placeholders policy.

## Known issues found in manual/browser testing (2026-09-15)

The first real browser testing of this feature (previously only exercised through
mocked-`core` component tests, and only after actually provisioning a full build
toolchain — mise, the Rust/wasm-bindgen chain — in the working environment) surfaced
several real issues no test had caught. All are now fixed except one intentionally
deferred item.

1. **Fixed: a merge row's right-click (and its own "..." trigger) fell through to
   the browser's native context menu instead of opening anything.** Root cause:
   `RoomNav.svelte`'s `oncontextmenu` handler and its `RoomOptionsMenu` render were
   both unconditionally gated on `room` (a real `RoomSummary`) — a merge row has no
   `room`, so neither ever fired, and `event.preventDefault()` was never called.
   `RoomOptionsMenu` itself isn't the right menu for a merge anyway (invite/leave/
   convert-to-group/"Merge with…" — nesting a merge inside a merge isn't a thing)
   — its real management surface is `MergeInfoDialog` (Phase 5's room-info panel),
   already reachable from inside a merged room's own header but never from the
   sidebar row itself. Fixed by giving a merge row its own right-click/"..." entry
   points that open `MergeInfoDialog` directly, mirroring the existing
   `contextRoom`/`contextOpen` pattern already used for real rows in the same file.
   Two new tests cover both entry points.
2. **Fixed: a merged room's window title never updated — `MergedRoomPage.svelte` had
   no `<svelte:head><title>` at all**, unlike every other real page (`RoomView.svelte`
   has one). Added, mirroring `RoomView`'s own `pageTitle` shape exactly (account-wide
   mention-count prefix + name + " - Sable"), keyed off the merge's own name. Two new
   tests cover the plain and mention-prefixed cases.
3. **Fixed: the composer's merge send-target picker rendered its icon at nearly
   double the size of every other toolbar icon** (`Avatar`'s "small" preset is 2.25rem;
   the toolbar's actual icon scale, used by every other button, is 1.25rem —
   `--size-x200`). Fixed with a specificity-safe descendant-selector override pairing
   `--avatar-size` with a matching `font-size` (mirroring `Avatar`'s own small/medium/
   large convention of pairing the two).
4. **Fixed: the icon-resolution chain's last-resort tier was Sable's own logo (a
   solid brand mark), which read as "this is a Sable-branded chat" and looked
   inconsistent with the thin regular-weight phosphor-icon toolbar around it** — worse,
   a real per-child icon (a parent Matrix space's own avatar, e.g. an iMessage-bridge
   space's icon) resolving correctly could still be mistaken for this brand fallback,
   since both looked like "some app's logo" at a glance. Replaced with a generic,
   unbranded `ArrowsMergeIcon` (phosphor-svelte, regular weight, the user's own choice)
   rendered as `Avatar`'s own fallback content (the same mechanism `RoomIcon` already
   uses for a real room's glyph) at every one of `resolveMergeChildIcon`'s four render
   sites (`MergeTargetPicker.svelte`, `MergeTargetMenu.svelte`, `MergeInfoDialog.svelte`,
   `TimelineItem.svelte`'s source badge) — `resolveMergeChildIcon` now returns
   `string | null` (`null` = "show the glyph") instead of ever returning a brand asset
   URL. `SABLE_FALLBACK_ICON` no longer exists.
5. **Fixed: after creating a merge, the flow silently landed back on the previous
   view instead of the new merge — a real race, not a missing feature.**
   `RoomOptionsMenu.svelte`'s `createMerge` already called `goto()` to the new merge's
   route (a Phase 6 judgment call), but `MergeCreateDialog.svelte`'s `apply()` called
   `close()` _before_ that `goto()` had a chance to resolve. Closing flips this
   dialog's `open`, which `DialogFrame`'s `holdOverlayBack` reacts to by popping its
   own shallow history entry via a raw, unconditional `history.go(-1)` — a real race
   against the still-in-flight navigation that, depending on timing, steps back over
   it and silently lands back on the pre-merge view. Fixed by awaiting `onCreate`
   (which now returns a promise) before calling `close()`, so the real navigation's
   own page-state update lands first and the close-triggered pop correctly becomes a
   no-op by the time it runs. Note for whoever next touches `MergeCreateDialog.svelte.
   test.ts`: this ordering could not be asserted via the dialog's bindable `open` in
   that file's mocked environment — `holdOverlayBack`'s own effect reacts to the
   necessarily-unfaithful `$app/navigation`/`$app/state` mocks and force-flips `open`
   on its own regardless of this fix (same pre-existing limitation already noted
   against `MergeInfoDialog.svelte.test.ts`'s dissolve-detection test) — verified by
   direct code review instead, plus a narrower test confirming an async `onCreate`
   still works correctly.
6. **Resolved: a visual indicator distinguishing a merged row from a real room/DM in
   the chat list.** User chose "subtext label under the name" (of four proposed
   options) — a merge row's `.room-topic` slot (empty until now) shows
   `nav.mergeChildCount` ("N chats merged"), the same slot a real DM uses for its topic
   or peer status. `MergeRow` gained a `childCount` field for this.
7. **Fixed: a freshly created merge disappeared on refresh.** First diagnosis was
   wrong and was reverted: assumed a debounce-timing race (`AccountSync`'s 2s
   default debounce) and added an unproven `flushPending`/`visibilitychange`/
   `pagehide` mechanism — the user reported waiting well past 2 seconds before
   reloading and still losing the merge, disproving that theory outright. Reverted
   that entire change (`AccountSync.flushPending`, its `+layout.svelte` wiring, its
   three tests) rather than leave unproven speculative code in place claiming to be
   a fix.
   **Actual root cause, found by writing a real snapshot→JSON→adopt round-trip test
   for `mergedRoomsDocument`** (which passed, ruling out the schema/parsing layer)
   and then tracing `+layout.svelte`'s `accountSync.start()` call site: it was
   gated on a single `!preferences.settingsSync` check that blocked **every**
   document in `syncDocuments` — settings, workspace layout, recent emoji, drafts,
   scheduled messages, and merges alike — whenever the user had not opted into
   the "Sync settings across devices" preference (`settingsSync` defaults to
   **`false`**). `draftsDocument` already had its own independent
   `enabled: () => preferences.syncDrafts` (defaulting `true`) specifically so
   drafts wouldn't depend on that unrelated privacy toggle — but that per-document
   `enabled` check is only ever reached _inside_ `AccountSync`, after `start()` has
   already run; the outer gate prevented `start()` from running at all, silently
   defeating it. So drafts and scheduled messages had this exact same bug the whole
   time, merges just made it obvious because the whole point of a merge is to
   persist across sessions. **Fix**: removed the outer `settingsSync` gate from
   `+layout.svelte`'s `accountSync.start()` call — it now starts whenever
   `core.status === 'ready'`, full stop. Added `enabled: () => preferences.settingsSync`
   directly to `settingsDocument`, `workspaceDocument`, and `recentEmojiDocument`
   (the genuinely-optional preferences that hint text already documents as covered
   by that toggle), preserving their existing opt-in behavior exactly. Left
   `scheduledDocument` and `mergedRoomsDocument` with no `enabled` gate at all —
   unconditionally synced, matching the original design's own stated assumption
   that account data is their _only_ persistence layer, no separate toggle needed.
   Four new tests in `sync-documents.test.ts`: the real round-trip test, and three
   locking in the exact gating contract (settings/workspace/recent-emoji still gate
   on `settingsSync`; scheduled messages and merges never do; drafts gate on their
   own `syncDrafts`, independent of `settingsSync`).
8. **To do, not started: a deep-link into a hidden merge child carrying `?event=`
   drops the event instead of jumping to it.** `RoomOrForumPage.svelte`'s redirect
   to the merge only carries `?child=<roomId>`; `MergedTimeline.mode` is hardcoded
   to `{ kind: 'live' }` (`merged-timeline.svelte.ts:16,38`, a `readonly` field) and
   has never supported anything else, so there's nowhere for the event id to go.
   Real-world sources of `?event=` were traced and narrowed down: an in-chat
   permalink click and an invite-link join were both ruled out as not realistically
   reachable here (the redirect only fires for a room you're already a member of —
   a permalink to a room you're not in never reaches this code path, and a room
   you just freshly joined can't simultaneously already be one of your own merge's
   configured children). **Search is the real, common case** — a result can land on
   any joined room including a hidden child, and clicking one is an everyday action.
   Bookmarks are the same shape of risk, just used less often.

   Two implementation options were discussed; **the direction to build is the
   second one**, not the simpler first one:
   1. _(Rejected — simpler, but not the chosen direction)_ Extend the existing
      space/folder exemption in `RoomOrForumPage.svelte` (opening a hidden child via
      its own space/folder already skips the merge redirect and renders the real
      room, "exactly as if merging never happened") to also skip the redirect
      whenever the incoming link carries `?event=`. Reuses `RoomTimeline`'s already-
      working `{ kind: 'focused', eventId }` mode and `TimelineList.svelte`'s
      `focusEventId` scroll-and-highlight logic with zero changes to
      `MergedTimeline`/`MergedRoomPage`. Rejected because it breaks the "children
      are invisible everywhere" guarantee for this case, even though only for a
      deliberate, user-initiated jump.
   2. **(Chosen direction) Give `MergedTimeline` a real focused mode**, so a
      search-result click lands inside the merge itself, focused on that message,
      rather than breaking out to the real child room. This is a genuine
      architecture change, not a small patch — open design questions to resolve
      before implementing:
      - `mode` needs to stop being the hardcoded `MERGED_MODE` constant.
      - What do the _other_ (non-target) children do while one child is focused?
        Backward-paginating them all to roughly the same timestamp is expensive and
        they may have nothing loaded that far back at all; showing only the focused
        child's thread stops looking like a merged view at that point. There isn't
        an obviously correct answer yet — a merged view's whole premise is "everyone
        live, now," and a focused moment in one child's history has no clean
        multi-service analog. This needs a real design pass, not just engineering,
        before implementation starts.
      - How pagination-back-to-live works afterward (returning from a focused
        moment to the normal live merged view) also needs a defined behavior —
        `RoomTimeline`'s own real-room equivalent for this isn't a direct template
        here since it only ever manages one room's state, not several independently-
        paced ones.

9. **To do, not started: a merged row's topic-line slot is left blank.** The
   sidebar previously showed a "N chats merged" subtext where a real room
   shows its topic; that subtext is being replaced by a visual indicator on
   the avatar instead (a merge no longer needs the text to be recognizable),
   which frees the topic-line slot up. The intent is to show the topic of
   whichever child room had its topic changed most recently, but this isn't
   buildable yet: `RoomSummary.topic` (`src/generated/protocol.ts`) has no
   associated timestamp, and the Rust core's own cached room state
   (`MinimalStateEvent` in matrix-sdk-base) doesn't carry one either, so
   there's nothing to compare across children. Getting the real timestamp
   requires a Rust core change mirroring the existing `room_avatar_url()`
   pattern in `crates/sable-core/src/view.rs` (an async per-room state-event
   lookup already used for exactly this "the cache doesn't have enough"
   situation) — a new cached field, a new async lookup, and one new field on
   the `RoomSummary` struct in `crates/sable-core/src/protocol.rs`, which
   auto-propagates to the TS protocol type. Roughly a 4-file, ~15-20 line
   change, but it's a Rust/WASM change requiring a rebuild. Left blank for
   now rather than shipping a same-day approximation (e.g. the primary
   child's topic), since the topic slot has real potential to carry useful
   information and is worth building properly rather than replacing one
   stale signal with another.

## Session handoff — read this first if picking the project back up

**Progress as of 2026-09-15**: Phases 1, 2, 3, 3b, 4, 5, and 6 are all done per their
own entries above — nothing has been committed at any point in this project, see
`git status` in the repo root. Phase 5 (room-info panel, real read-receipt fan-out,
foreground notification identity, real cross-child pin aggregation, the
deep-link-to-merge redirect) was independently verified in the same session it was
built: every test file it touched was re-run directly (not taken on the dispatch's own
word), `oxlint`/`oxlint --type-aware`/`eslint --max-warnings 0` and a full-project
`svelte-check` were all run to completion — see Phase 5's own as-built notes above for
exact counts and the two real, non-pre-existing bugs that verification caught before
they shipped (a `SvelteMap`-caused infinite effect loop, since fixed; a stale claim in
this doc's own earlier research about `NotificationCenter.readRoom()` having no
callers, corrected in place). Phase 6 (creation UX + search) was dispatched
concurrently in the same working tree by a separate session and reports itself done —
see its own as-built notes above; this session did not independently re-verify Phase
6's internals, only confirmed its concurrent edits to `MergedRoomPage.svelte`'s shared
header landed without clobbering Phase 5's own edits there.

The DM list filters out any merge's children and shows one synthesized,
correctly-sorted merge row in their place; clicking it opens a real merged-room page —
`MergedRoomPage.svelte` — with a live, interleaved, paginating timeline, per-message
source badges, explicit encryption flags, a working composer (text, attachments,
stickers, GIFs, polls, location, scheduled sends, aggregated scheduled-message
visibility), and a send-target picker that follows Round 10's event-triggered
auto-follow model (recomputes on open and on a genuine new inbound message, otherwise
sticks; a manual pick, a reply/edit lock, or a redirected deep-link all stick the same
way). All eight per-item actions (react/retry/cancel/edit/delete/reply/vote-poll/
end-poll) route to each message's own child room in a merged view; pin status/toggle
is now real and aggregated across every child, not hidden. Reading the merged view
sends real per-child read receipts. A merge's own room-info panel (rename, change
primary, set notifications, add/remove children, dissolve) is reachable from its
header. In-app notifications for a merge's children identify as the merge (name,
shared preview, one coalesced OS notification, independent mute/mentions/all mode) and
suppress correctly while that merge is open; any navigation attempt that would land on
a hidden child (a notification click, a permalink, a search result, ...) redirects to
its merge with the send-target picker locked to that child instead. Background/OS push
notification identity remains explicitly out of scope for v1 (confirmed by the user).
Per Phase 6's own as-built notes, merge creation (a "Merge with…" item on a DM's
options menu, `MessageForwardDialog`-shaped picker) and merged search (a `merge:`
query chip) are also now built — read that phase's own entry for its specifics.

**Working philosophy the user stated explicitly, applies broadly, not just to Phase
5/6**: build toward a functional proof of concept; note ancillary issues discovered
along the way rather than stopping to fix every one immediately; fix them later. Keep
this in mind when scoping future dispatches — don't let a phase balloon trying to
close every gap its own research happens to surface, the way earlier phases sometimes
reasonably did (Phase 4 folding in the seven-action wiring gap was the right call
because reply-lock genuinely couldn't work without it; not every discovered gap
clears that bar).

**Process notes that apply to all future phases** (established and reinforced
repeatedly across this project, see the "No placeholders policy" feedback memory too
if using Claude Code's memory system for this project):

- No arbitrary/unreviewed shortcut ships silently — surface it, even mid-dispatch.
- A working stub is still a stub; a control that looks functional but silently lies
  about state (the original, since-fixed pin-star problem) is worse than an honestly
  absent one.
- Phases are allowed to leave honest, visible gaps for a later phase to close (the
  "dangling" sidebar row between Phase 2 and Phase 3b was fine) — the policy is about
  arbitrary/hidden shortcuts, not about every phase being independently complete.
- Before reporting a dispatch's work as done, verify it directly — re-run its tests,
  read its most novel/risky code, don't just relay its own summary. This has caught
  real issues every single phase so far (a missed budget check in Phase 2's badge
  logic, a bug in Phase 4's mute-gating, an easy fix for Phase 4's scheduled-messages
  gap the dispatch had wrongly written off as unscoped new work).

All six phases of the original build order are now done, and both Phase 5 and Phase 6
have been independently re-verified by the coordinating session after both landed
together (not just taken on either dispatch's own word): a full `pnpm exec vitest run`
across the whole project (2185 passed, 7 failed — all 7 the pre-existing
WASM-module-not-built environmental failures in `src/transport/web.test.ts`/
`src/lib/core/client.svelte.test.ts`, neither file touched by merged-rooms, same class
of failure every prior phase already noted), a project-wide `svelte-check` (3 errors,
same 3 pre-existing WASM-module ones, 0 attributable to either phase), and a direct
`eslint --max-warnings 0` + full read-through of the highest-risk new/changed files
(`pinned-events.svelte.ts`'s `loadMany`/`toggle`, `notifications.svelte.ts`'s identity
keying and gating order, `RoomOrForumPage.svelte`'s redirect gate, `merge-read-
receipts.ts`) — all confirmed sound and matching their own as-built descriptions above,
including the flagged `SvelteMap`-infinite-loop bug fix (verified `#byRoom` is in fact
a plain `Map` with the explanatory disable comment in place). There is no more planned
work queued for this feature — treat it as a completed proof of concept unless new
requirements come in.
