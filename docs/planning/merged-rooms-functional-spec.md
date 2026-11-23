# Functional specification: merged conversations

**Status**: describes a feature already implemented once (uncommitted, on the
`merged-conversations` branch) as a proof of concept. This document is written so the
feature could be **re-implemented from scratch** against a current copy of the
codebase, independent of that branch's actual commits or file layout. It captures
decisions and behavior, not code structure — a reimplementation is free to organize
files differently as long as the behavior described here matches.

Companion reading, not required to act on this spec but useful for _why_ certain
architectural choices were made: `merged-rooms.md` (the full decision log this spec was
distilled from) and `README.md` (this codebase's general command-bus/account-data
conventions, referenced throughout §4).

---

## 1. Problem statement

A user who talks to the same real person across several bridged chat networks (e.g.
Discord, WhatsApp, Signal, iMessage, a native Matrix DM — each bridged into its own
Matrix room) ends up with that one relationship fragmented across multiple separate
Matrix rooms. Their contact messages them on whatever network is open at the time, so
the conversation's history, unread state, and "where do I reply" context are all split
across rooms with no connection to each other.

**Goal**: let the user manually group several existing Matrix rooms into one merged
conversation that behaves, in the client, like a single ongoing chat — while leaving
every underlying room completely real, unmodified, and usable normally (including on
every other Matrix client the account is logged into).

## 2. Goals and non-goals

**Goals (v1):**

- Manually select 2+ existing **direct-message** rooms and merge them into one
  client-side conversation.
- A genuinely interleaved, live timeline across all merged rooms — not a lighter
  "linked rooms" list.
- Sending from the merged view routes to whichever real child room is currently
  targeted, with no change to how a message is actually sent.
- Full editability after creation: add/remove children, rename, change which child is
  "primary," dissolve the merge entirely — all without data loss (the real rooms and
  their history are untouched by any of this).
- Settings/state sync across the user's own devices.
- **Zero footprint on other Matrix clients.** A different client on the same account
  must render every room normally, with no visible trace that merging was ever used in
  this client. This is a hard requirement, not a nice-to-have, and it shapes the
  storage design in §4. The one deliberate exception is notification settings: the
  merge's notification mode is a bulk setter for the child rooms' own notification
  rules, which are ordinary room settings that other clients see (§6.6).

**Explicit non-goals for v1** (see §8 for the full deferred list):

- Group rooms / non-DM rooms.
- Server-side or protocol-level merging of any kind — this is a display/routing trick,
  never a new kind of Matrix room.
- Background/OS push notifications identifying as the merge (foreground/in-app only).
- Voice/video calls through a merged room.
- Nesting a merge inside a Space/folder, or inside another merge.

## 3. Terminology

| Term                        | Meaning                                                                                                                                                   |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Child room**              | A real, ordinary Matrix room that's a member of a merge. Unmodified; looks identical to any other client.                                                 |
| **Merge** / **merged room** | The client-side-only virtual conversation representing a group of child rooms. Has no Matrix `room_id` — never create one on the homeserver.              |
| **Primary child**           | One designated child room per merge; source of the merge's displayed avatar. Explicit field, not "whichever child is first in the list" (see §4 for why). |
| **Send target**             | Which child room an outgoing message in the merged composer will actually be sent to right now.                                                           |
| **Auto-follow**             | The mode where the send target recomputes automatically based on recent activity (see §6.1). The alternative is **pinned** mode.                          |

## 4. Data model

### 4.1 Storage mechanism and why

Store the entire feature's configuration in **one Matrix global account-data event**,
synced automatically to every device via ordinary Matrix account-data sync — the same
mechanism that already carries push rules, direct-message mappings, etc.

This single decision satisfies several requirements at once, which is why it's the
foundation of everything else in this spec:

- **No server/protocol changes of any kind.** Account data of a type a client doesn't
  recognize is simply ignored by that client — it's never specially rendered. This
  gives "zero footprint on other clients" (§2) for free, with no extra design work.
- **Cross-device sync is free.** Account data already syncs automatically; no bespoke
  sync protocol needs building.
- **No new persistent storage for timeline content.** Only the merge _configuration_
  (which rooms, names, flags) needs a durable store. The merged _timeline_ itself needs
  none — every child room's messages are already durable via the client's normal
  per-room sync/cache; the merge is a live, in-memory computation performed fresh each
  time the merged view is opened (detail in §6.2).

If a target codebase has no generic "read/write arbitrary account-data JSON, get
notified on any incoming account-data change" mechanism already, building one (or a
narrow equivalent scoped to this one event type) is a prerequisite for everything else
in this spec and should be the first implementation step. Avoid routing this feature
through a bespoke, type-specific backend module if a generic account-data channel is
available or buildable — the data here is small, infrequent, and has no latency-
sensitive consumer, so there is no efficiency argument for anything heavier.

### 4.2 Account-data event type

```
org.shadowdrake.merged_rooms
```

**Naming rationale, worth preserving in a reimplementation**: this intentionally avoids
any application-specific branding (e.g. a `moe.sable.*`-style namespace). The feature
conceptually isn't specific to one client — it's a general "merge these rooms" idea any
Matrix client could implement — so the namespace was chosen to be a neutral,
non-client-branded reverse-DNS string from the start, the same way `im.ponies.*`
(custom emoji) became a de facto cross-client standard without ever going through the
official spec process. Do **not** use a bare `m.*` prefix (reserved for the official
Matrix spec) or an `org.matrix.msc####.*` prefix (reserved for an event type pending
through the MSC process — this feature requires no server/protocol change, so it isn't
an MSC candidate).

### 4.3 JSON shape

```jsonc
{
  "v": 1,
  "merges": {
    // Key = client-generated synthetic id (e.g. a UUIDv4 string), stable for the
    // life of the merge. This is the identifier the frontend uses everywhere a real
    // room id would normally go (sidebar row key, unread-badge/notification-alert
    // key, route param, etc.) —
    // but it is NEVER a syntactically valid Matrix room id and must never be sent to
    // the homeserver as one.
    "<synthetic-id>": {
      "name": "Jane Doe", // stored directly, never derived from a child room's name at read time
      "primary": "!abc123:example.org", // MUST be one of children[].roomId. Source of the merge's displayed avatar
      // and the initial send-target default for a merge with no activity yet.
      "children": [
        { "roomId": "!abc123:example.org", "icon": null },
        { "roomId": "!def456:example.org", "icon": null },
        // icon: an uploaded-media URI, or null to fall through the icon-resolution
        // chain described in §6.5.
      ],
      "autoFollow": true, // true = send target follows recent activity, computed live (§6.1).
      // false = send target pinned to lastManualTarget.
      "lastManualTarget": "!abc123:example.org",
      // The last child the user *deliberately* selected — a direct picker
      // tap, or a reply/edit lock (§6.1). Seeded to `primary` at creation.
      // Only an explicit user action ever writes this field; auto-follow's
      // own live computation never does.
      // No notification mode lives in this document. Each child room keeps its
      // own notification rule — `all` | `mentions` | `mute`, or absent to
      // follow the account default — and that per-child rule is the single
      // source of truth for what a merged conversation does with an incoming
      // message (§6.4, §6.6). A `notifications` key left over from an older
      // build is legacy: parsing drops it, so it never survives a round trip,
      // and it feeds nothing.
    },
  },
}
```

**Field design notes that matter for correctness, not just style:**

- `primary` is a **discrete field**, not "whichever child is first in the array."
  Editing (adding/removing children) is a hard v1 requirement (§7.1); if primary were
  implicit array position, removing a room from the middle of the list would silently
  reassign which room the merge's name/avatar derive from, with no explicit signal to
  the user. Removing the room currently marked primary must be handled as an explicit
  case (reassign to another remaining child) rather than an implicit reindex.
- `lastManualTarget` is **separate from** whatever auto-follow's live computation
  currently shows. Auto-follow mode computes its displayed target live and never writes
  it back into this field; only this document's state when the mode is _not_
  auto-follow reads `lastManualTarget` directly. See §6.1 for the full state machine.
- A merge document is dropped if it fails to parse (e.g. `primary` not among
  `children`, fewer than 2 children) — drop that **one entry**, not the whole
  document. A client crash or one corrupted entry must never take down every other
  configured merge. A legacy `notifications` key is **not** a parse failure: it is
  ignored (and dropped), and a document with no such key at all is valid — that key
  simply is not part of the shape any more.

### 4.4 Validation rules (enforced on write, not just on read)

- **Minimum 2 children.** A merge that would be edited down to 1 child auto-dissolves
  instead of persisting as a 1-child "merge" (§7.4).
- **`primary` must be a current child.** Any mutation that would violate this (e.g.
  removing the primary child) must explicitly reassign `primary` as part of the same
  operation, never leave it dangling.
- **No cross-merge exclusivity.** A room is allowed to belong to more than one merge
  simultaneously. This is a deliberate decision, not an oversight: the alternative
  (enforcing one-merge-per-room) was considered and rejected as unnecessary engineering
  effort for a near-zero-probability real-world case. If a room does end up in two
  merges, both merges independently and correctly show its messages/unread
  contribution — accepted, not treated as an error state anywhere in the system.
- **No per-merge schema version**; only the top-level `v` for the whole document, for
  future migration (bump + add fallback parsing for old shapes, don't rewrite in
  place — mirrors how this codebase's other synced documents, and its persona-identity
  system, already handle a version bump without breaking existing data).

## 5. How this must NOT be modeled (constraints from the host codebase's architecture)

These constraints come from how Sable-next's existing room/timeline layer is built, and
apply to any Matrix client with a similar architecture (a real-room-keyed timeline
cache, a room list streamed from the SDK's own live sliding-sync state). A
reimplementer working against a _different_ client architecture should treat this
section as "why a merge can't just be injected into the normal room list/timeline" and
re-derive the equivalent constraint for their own codebase rather than assuming none
exists.

- **A merge must never acquire a real, type-valid Matrix room id.** The normal room
  list's room-identifier type is typically enforced at the type-system level to be a
  real, spec-valid room id. Do not weaken that type system-wide just to let a synthetic
  merge "pass" as a room — keep merges as a **separate, frontend-only list/concept**
  that gets **merged into the sidebar only at render time**. This avoids a
  protocol-wide breaking change and keeps the core sync/room layer honest: it stays
  exclusively about real rooms.
- **A per-room timeline cache (one live timeline object per room id) cannot be
  party to a merge directly.** There is normally no existing abstraction for
  interleaving N separate room timelines into one. This is genuinely new work, not a
  small extension of the existing single-room timeline code — budget for it as such.
  The correct design is: subscribe concurrently to each child room's own
  _already-existing_, unmodified per-room timeline subscription mechanism, and
  interleave the results into a new, separate, synthetic ordered view — never touching
  or special-casing the real per-room timeline machinery itself.
- **No new backend/protocol work should be needed at all**, assuming the host
  codebase already has (a) a generic account-data read/write channel (§4.1) and (b) a
  generic per-room timeline subscription/pagination primitive. Everything in this spec
  is achievable as pure frontend/display logic on top of those two primitives. If
  either primitive doesn't exist yet in the target codebase, building the generic
  version (not a merge-specific one) is a prerequisite, since other features likely
  want it too.

## 6. Core behavior specification

### 6.1 Send-target selection (the "auto-follow" state machine)

This is the single most subtle piece of behavior in the whole feature — get this state
machine exactly right, since an earlier, looser description of it ("continuously
follows the most recently active child") was tried and found to not match the actually
desired behavior.

**State**: one send target (a child room id) is active at any time, per open merged
conversation. Two modes control how it's set: `autoFollow: true/false` (§4.3).

**While `autoFollow` is `true`,** the target is recomputed **only** at two specific
moments — never continuously, never on every render:

1. **Opening the conversation.** This includes every time the user navigates into it —
   not just a cold app launch. Navigating away and back within the same session
   re-triggers this too.
2. **A new inbound message arriving while the conversation is already open.**

Each trigger computes the same rule: **whichever child room has the single most recent
message, sent or received, full stop.** This is a real nuance — it is _not_ "whichever
child most recently received an inbound message," because your own sent messages count
too, _at trigger time_. Concrete example that pins this down: a conversation opens with
child A having the most recent activity (A is selected). The user manually switches to
child B and sends a message there, then closes the app without a reply arriving. On
reopening later — no new inbound message has happened — triggering "open" recomputes
and lands back on **B**, because the user's own last send is now the most recent
activity overall. It does not revert to A.

**Between triggers**, whatever is currently selected simply stays selected —
**including through the user's own sends.** Sending a message does not, by itself,
jump the target anywhere. This is where "not affected by your own sends" actually
lives: not at the trigger computation (which does consider sends, per above), but in
the gap between triggers, where nothing recomputes at all.

**A manual pick** (the user directly selecting a child in the picker UI) sets the
active target immediately and does **not** flip `autoFollow` to `false`. It simply
becomes "whatever's currently selected" per the previous paragraph — it sticks until
the next trigger fires (a fresh open, or a new inbound message), at which point
auto-follow, if still `true`, is free to recompute and override it. The toggle itself
is a separate, independent piece of state the user controls explicitly.

**While `autoFollow` is `false` ("pinned" mode):** the active target is always exactly
`lastManualTarget`, read live — there is no separate "frozen" controller state to
maintain. A manual pick while pinned writes `lastManualTarget` and the displayed target
updates immediately, with no special-casing. Flipping the toggle off instantly freezes
on whatever `lastManualTarget` currently holds.

**Reply-to-lock and edit-lock are the exact same mechanism as a manual pick, not a
separate concept.** Initiating a reply (or an edit) to an older message from a
_different_ child than the one currently targeted must re-target the send to that
specific message's own child room — unavoidable, since a reply cannot cross rooms in
Matrix. This re-target uses the identical "manual pick" code path (writes
`lastManualTarget`, becomes the active target, sticks the same way afterward) — do not
build reply/edit-lock as a separate transient state that reverts after the send
completes. Note that a reply/edit's send doesn't fire until later (the user is still
composing); the lock must be applied at the moment the reply/edit is initiated, not at
send time, so a target change that happens to occur in between doesn't silently
misdirect it.

**Notification clicks and other hidden-child deep links use this same mechanism too**
(§6.4, §6.7) — any path that would otherwise land the user on a hidden child room
should instead redirect into its merge with the send target locked to that specific
child, via the identical pick/lock call.

### 6.2 Timeline merging

- The merged timeline is a **live, in-memory interleave** of each child room's own,
  already-existing per-room timeline — sorted by event timestamp. No new persistent
  storage; nothing about this needs a database schema or a merged-event cache.
- **On first opening a merge**: seed the view from whatever window each child's own
  timeline already has loaded (typically its recent messages from live sync — already
  loaded, zero extra fetch). This alone satisfies "start from current state forward."
- **On scrolling to the top**: trigger backward pagination on whichever child(ren)
  currently sit at the oldest edge of the merged view's visible window, re-merge,
  repeat. This is lazy and on-demand — never eagerly backfill a child's full history on
  merge creation or on open.
- A **per-message identifier** must be resolvable back to its own originating child
  room id — every per-message action (pin, bookmark, edit, forward, report, view
  source, reply, delete, react, retry/cancel a failed send, vote/end a poll) must
  operate against that message's **own** child room, never against whatever the send
  picker currently shows. This routing is independent of send-target selection (§6.1)
  — a message from child A always acts on child A regardless of what the picker is
  currently pointed at.
- **Edits, redactions, and reactions** render as ordinary live timeline updates — no
  special merge-aware handling needed, since they ride along with each child's normal
  timeline subscription.
- **Consecutive-message visual grouping** (collapsing a same-sender run under one
  header) must **not** collapse across a child-room boundary, even within whatever time
  window a single room's UI would normally allow grouping — every message must show its
  origin clearly (§6.3), which a collapsed group would hide for all but the first
  message in it.
- Matrix Threads: out of scope — do not build thread-aware behavior for a merged view.

### 6.3 Per-message source identification

- Every message in the merged timeline shows a small **source indicator** (icon)
  identifying which child room/service it came from — not just a one-time picker
  state. Uses the same icon-resolution chain as the send picker (§6.5), resolved per
  message's own origin child, not the merge as a whole.
- Every message also shows an explicit **encryption-status flag** (encrypted /
  unencrypted / unknown-yet), since mixed encrypted and unencrypted children in the
  same merge is an expected, common case (e.g. a native encrypted Matrix DM merged with
  an unencrypted bridged room) — never render this silently the way a normal single
  room would (where the whole room shares one encryption state obvious from context).
  If the encryption state genuinely isn't resolved yet, show nothing rather than
  guessing "unencrypted."

### 6.4 Read receipts, typing indicators, unread/mute

- **Read receipts fan out per child.** Marking the merged view "read" up to some
  scroll position must translate into a **real read receipt sent to each affected
  child room**, for whichever event in that room was most recently visible — not just a
  local "looks read" UI state. Other clients/devices must see accurate unread state on
  each real room, not just inside the merged view. Compute this by walking the merged
  view's items up to the read boundary once, keeping a per-child "newest event at or
  before the boundary," and only sending a receipt for a child when that value has
  advanced since the last one sent for it (avoid redundant re-sends on every small
  scroll).
- **A read-receipts footer (who's seen this, up to where)** is shown in the merged
  view, combining the receipts from every child room into one view — not just the
  send-fan-out above; this is a separate, visible UI element.
- **Typing indicators**: show incoming typing indicators from **all** children in the
  merged view, aggregated — not just the current send target. Outbound typing (telling
  others you're typing) should target only whichever child the send picker currently
  points at, never broadcast to every child.
- **Unread badge**: a **plain sum** over the children's own badge counts — each joined
  child contributes exactly what its own row would show, taken through the same
  per-room unread function a single room uses (so the global badge defaults and a
  per-room "quiet"/mentions-only setting keep applying inside a merge, one child at a
  time, exactly as they apply outside one). **No merge-level narrowing** is applied on
  top of that sum: there is no merge-wide mode that a child's contribution is checked
  against first, because a merged view and its sidebar row are deliberately the same
  thing and must not disagree. A merge whose joined children all suppress their own
  badge therefore has nothing to add up and reads as fully read, and a merge with no
  joined child behaves the same way.
- **Notification mode / muting**: nothing is muted "at the merge level". What decides
  what a message gets is each child's **own** notification rule (`all` | `mentions` |
  `mute`, or no rule at all while it follows the account default) — read per child,
  exactly as it would be read for that room outside any merge. A merge's _displayed_
  notification mode is therefore **computed, not stored**: the single mode all of its
  joined children resolve to, **"Mixed"** when they disagree, and `all` when no child
  is joined (nothing to add up). Anywhere a merge is displayed alongside real rooms and
  would carry a mute/bell indicator, that indicator is computed the same way from the
  children's rules, so a merged row and its own merged view can never disagree. Setting
  the mode for the merge as a whole, when the user asks for it, is the bulk setter
  described in §6.6: it writes that mode into the children's own rules and stores
  nothing about the merge.
- **Mark read / mark unread**: acting on the merge marks (or unmarks) **every child**
  read at once — a single user action, fanned out, mirroring the read-receipt fan-out
  above (mark-unread does not need a receipt, just local unread-state bookkeeping per
  child).
- **Next-unread / "jump to next unread conversation"**: a merge counts as **one**
  conversation in this feature, not one-per-child. (The exact priority/ordering a merge
  should receive relative to real rooms in that jump sequence was left undecided when
  this spec was written — treat it as an open design question to resolve during
  reimplementation, not an already-settled requirement.)

### 6.5 Icon resolution

A single resolution chain is used everywhere a child room's identifying icon is shown
(the send picker, the per-message source badge, the room-info panel's child list):

1. **Manual override** — an icon explicitly uploaded/assigned to that specific child
   entry (`children[].icon` in §4.3), if present.
2. **Parent-space icon** — if the child room has a parent Matrix Space (common for
   bridge networks, which are often organized one-Space-per-network), use that Space's
   own avatar.
3. **Generic fallback glyph** — a neutral, unbranded icon (e.g. a generic "merge" or
   "link" symbol from whatever icon set the client already uses elsewhere), shown
   **only** as a true last resort.

**Important constraint on step 3, learned the hard way**: do **not** use the host
client's own brand/logo mark as this fallback. It reads as "this is a
[clientname]-branded chat," which is both inconsistent with the rest of a normal,
unbranded toolbar and genuinely confusing — a real per-child icon that resolves
correctly (e.g. a bridge network's own Space icon) can be mistaken for the brand
fallback, since both just look like "some app's logo" at a glance, defeating the whole
point of the source indicator. Use a generic, recognizably-not-a-specific-brand glyph
instead.

The merge's own **identity** (its sidebar row avatar, its header avatar) is a
**separate, simpler** rule: always the **primary child's own avatar directly** — not
this resolution chain, which answers a different question ("which service did this
specific message/child come from") than "what does the merge as a whole look like."

### 6.6 Notifications (foreground/in-app scope only — see §8 for the deferred background case)

- A notification for any child room's message must **identify as the merge** (its
  name, its own icon per the primary-child rule above) — never reveal the real hidden
  child room's name/identity in a foreground/in-app notification.
- **Grouping**: messages arriving from _different_ children of the same merge must
  coalesce into **one** shared in-app notification/preview, not one per child.
- **Gating**: what decides whether a message alerts at all is the **child's own**
  notification rule (`mute` suppresses entirely; `mentions` requires the message to
  actually be a mention), read per child and resolved by whatever mention-detection and
  per-room notification plumbing the host client already does for an ordinary room —
  do not build new mention-detection or a second, merge-specific gate for this. A merge
  adds **no filter of its own** on top of that: because the per-child rule is applied
  **before** any merge-aware bookkeeping, a filtered message behaves exactly as if it
  had never arrived, and one that passes is treated identically to how the same
  message in an unmerged room with the same rule would be treated.
- **Retirement/dismissal**: a merge's shared notification/preview must not clear just
  because _one_ child's unread count reaches zero — check every sibling child's own
  unread state before retiring the merge's shared notification, and only retire once
  **all** children have caught up.
- **Click-through**: clicking a notification must open the **merge**, never the real
  child room directly — and must additionally lock the send-target picker to whichever
  child the notification was actually about, using the same mechanism as a manual pick
  (§6.1). This generalizes beyond notifications specifically: **any** path that would
  otherwise navigate the user to a hidden child room directly (a permalink, a bookmark,
  a search result, an old deep link) should redirect into that child's merge the same
  way, picker locked to that child. Implement this as one general redirect gate on
  whatever routing layer resolves a room id to a page, rather than patching each
  individual entry point (notifications, search, bookmarks, ...) separately.
- **While a merge is actively open**, suppress further in-app notification popups for
  its own children — the same way opening a normal room suppresses popups for that
  room, generalized to "any of this merge's children."
- **The merge's mode picker is a bulk setter over the children's own rules.** Changing
  the mode for the merge as a whole writes that mode into **every joined child's own**
  notification rule in one go — a real per-room setting write, on the user's other
  devices and visible to their other clients, exactly like setting it on each room
  separately — and offers an **undo toast** that hands each touched room back the rule
  it had before (including a room that previously had no rule and followed the account
  default). Undo is deliberately part of the contract: this is the one place where a
  merge-side UI choice changes real room settings, so the user must always be able to
  take it back in one step. Any single child can then be overridden back the other way
  from the merge's settings, per child, including a "Follow default" option that drops
  that child's rule again (see §7.2).

### 6.7 Search

- Results across a merge's children should be returned as **one globally
  interleaved, correctly ranked list** — not grouped or labeled by which child each hit
  came from in the base case, though showing per-hit source attribution is a reasonable
  enhancement if the underlying search mechanism already tracks per-hit room origin
  (optional; not a hard requirement).
- If the host client has an existing multi-room search scoping mechanism (e.g. "search
  within this folder/space"), extend it with an equivalent "search within this merge"
  scope, feeding the merge's full child-room-id list into whatever room-filter the
  existing mechanism already accepts — do not build a separate, bespoke search path for
  merges if the existing one already supports an arbitrary room-id allow-list.
- A server-side single-room search API, if the host client has one, correctly never
  applies to a merge (a merge is never exactly one room) — falling back to whatever the
  client's local/index-based search already does for a multi-room query is expected
  behavior, not a limitation specific to this feature.
- Opening a search hit that belongs to a hidden child room must go through the same
  general hidden-child redirect described in §6.6 (open the merge, lock the picker) —
  do not special-case search's own result-click handler separately.

### 6.8 Pinned messages

- Pin status and the ability to toggle it must work correctly across **every** child of
  an open merge, aggregated — not just the currently-targeted child. A flat union of
  pinned-event ids across all children is sufficient and safe, since Matrix event ids
  are globally unique — no risk of collision when merging per-child pinned-id sets.
- Toggling pin/unpin on a specific message must act on **that message's own** child
  room (per §6.2's per-message routing), independent of the current send target.
- If building this incrementally, it is acceptable to ship the merged view with the pin
  action temporarily hidden/disabled rather than showing a star that claims a wrong or
  stuck state — but treat that as an explicit, visibly-absent gap to close, never ship
  a pin control that looks interactive but silently fails to reflect real state.

### 6.9 Composer behavior

- The merged view's composer should be the **same** composer component/experience used
  for a normal single room — same editing-your-last-message behavior, same encryption
  status display, same focus/keyboard handling — not a separate, reduced composer
  built just for merges. The only merge-specific addition is the send-target picker
  itself (§6.1) docked alongside it.
- **Drafts are shared**, one draft per merge regardless of which child is currently
  targeted — never fragment a draft per child room. If the host client's draft
  mechanism is keyed by room id, key a merge's draft by the merge's own synthetic id
  instead, so the single shared draft persists correctly even as the send target moves.
  Drafts should sync across devices the same way a normal room's draft does, if the
  host client already syncs drafts.
- **Scheduled/delayed sends** (if the host client supports scheduling a message to send
  later), and any "your currently pending scheduled messages" list, must show items
  across **all** of a merge's children when viewed from the merged conversation, not
  just whatever child is currently targeted — otherwise a scheduled send silently
  "disappears" from view the moment auto-follow moves the picker away from the child it
  was scheduled in.

## 7. Creation and management UX

### 7.1 Creating a merge

- Entry point: an option on a DM room's existing context/options menu (e.g. "Merge
  with…"), available whenever at least one other eligible DM room exists to merge with.
- Flow: a search + multi-select picker over the user's other joined DM rooms (reuse
  whatever "forward this message to…" / multi-room-picker UI pattern the host client
  already has, if one exists — this is a very close structural match).
- **No confirmation dialog** — applies immediately once the user confirms their
  selection in the picker. The operation is treated as cheap, lossless, and fully
  reversible (unmerging/dissolving never deletes any real message), so a confirmation
  step was deliberately judged unnecessary friction.
- Defaults, no extra input step required: `primary` = the room the flow was started
  from; `name` = that room's current display name. Both are editable afterward via the
  management panel (§7.2). The picker also carries a notification-mode Select, labelled
  "Notifications for the merged rooms", whose hint says plainly what it does: it sets
  that mode on **every room in the merge**, changing the rooms' own settings on all the
  user's devices. It defaults to the primary room's current mode (its own rule, or the
  account default while it has none) and stays editable right there in the dialog,
  before the user confirms; confirming applies that mode to every joined child's own
  rule, with an undo toast afterwards (§6.6).
- Do **not** exclude or flag rooms that are already a member of another merge in this
  picker (§4.4's no-exclusivity rule applies here too).
- After a successful creation, navigate the user into the newly created merge
  immediately, as visible confirmation that it worked — don't leave them wherever they
  were with no feedback beyond the origin room quietly vanishing from the DM list.

### 7.2 Managing an existing merge

- A room-info-style panel, reachable from the merged conversation's own header,
  provides: rename, change primary child, the notification-mode controls described in
  the next two bullets, add a child (same picker pattern as creation, filtered to
  exclude current children), remove a child (no confirmation — consistent with §7.1's
  reasoning), and dissolve the whole merge.
- Its notification-mode control shows the **computed** mode of §6.4/§6.6 — the mode the
  joined children agree on, or the read-only **"Mixed"** placeholder when they do not,
  with the three real modes still pickable underneath it — and picking one applies it to
  every joined child as a bulk write of their own rules, with an undo (§6.6). A child
  that is currently joined also gets its **own** mode Select on its row in this panel,
  for overriding it individually: **Follow default** (drops that child's rule, so it
  follows the account default again), **All**, **Mentions** or **Mute**. A child that
  is not a joined room has no rule of its own to edit and shows nothing but its remove
  control.
- **Adding a room to an existing merge** brings it onto the mode the merge already
  behaves under, rather than letting it arrive on an unrelated one: if all the other
  joined children agree on one mode, and the newcomer does not already behave that way,
  the newcomer's own rule is set to it (with an undo toast). Where the existing
  children disagree, and where the newcomer would be the merge's only joined child,
  **nothing** is written — a disagreement is not silently resolved by picking a side.
- This panel does **not** need the full weight of a normal room's settings UI (which
  typically handles permissions/power-levels/membership for a real room) — a merge has
  no server-side permissions model at all; keep this panel small and flat.
- **Dissolving a merge** — unlike every other mutation in this feature — **should ask
  for confirmation first.** (This is a deliberate refinement over an earlier version of
  this design that applied the "no confirmation" rule uniformly; dissolving is
  judged risky enough, as the one merge-ending action, to warrant an explicit
  confirm/cancel step even though it's non-destructive to real data.)
- Dissolving (by any path — the explicit button, or an edit that drops children below
  the minimum, §4.4) must land the user somewhere sensible, not on a broken "this
  conversation no longer exists" error page. A self-triggered dissolve (the user
  dissolving the merge they're currently viewing) should navigate back to the DM list.
  An auto-dissolve triggered by removing a child while _not_ currently viewing that
  merge needs no special navigation.

### 7.3 Opening a hidden child room directly

- A child room must remain **fully normal** when reached through any path other than
  its merge — in particular, opening it directly from within its own parent
  Space/folder view (if the host client has that concept) must show it exactly as if
  merging had never happened: no banner, no indicator, no redirect. This is the one
  deliberate exception to the "redirect hidden children into their merge" rule in §6.6
  — it only applies to notification/permalink/search/deep-link-style navigation, not to
  a room the user is deliberately browsing to within a space/folder they already have
  open.
- Elsewhere (the flat top-level DM/conversations list specifically), a merge's children
  must be **hidden** — filtered out of that one list — while remaining normally visible
  in any other room-listing view (space members, folders, etc.) that isn't the flat DM
  list.

### 7.4 Auto-dissolve rule

A merge automatically dissolves (its account-data entry is deleted, all children
restored to normal visibility) the moment an edit would leave it with fewer than 2
children. Enforce this at the point of the mutation itself (removing a child), not as a
separate cleanup pass.

## 8. Explicitly out of scope / deferred for v1

These were deliberately **not** built, with reasoning — a reimplementer should treat
these as open follow-up work, not oversights to silently "fix" by including them in a
v1 re-implementation without separately deciding to:

- **Background/OS push notification identity.** A background push notification (the
  OS-level kind delivered with no app session running) will show the real child room's
  name, not merge-branded. Building this requires new infrastructure (the background
  delivery path typically has no access to the merge configuration at all, unlike the
  foreground/in-app path) — judged not worth the complexity/staleness-risk tradeoff for
  v1. The foreground gap this leaves is honest and low-severity, not a silent lie.
- **Folder/Space nesting of a merge.** A merge only needs correct placement in the flat
  DM list; it does not need to be placeable inside a folder/Space alongside real rooms.
- **A focused/event-anchored deep link into a merge.** If a link or search result wants
  to jump to one _specific_ historical message inside a merge (as opposed to just
  opening the merge live), this is unsupported — the merge opens live, not scrolled to
  that message. This has a real, not-yet-resolved design question behind it (while one
  child is focused on an old moment, what do the _other_ children show? A merged view's
  whole premise is "everyone, live, now" — a focused single-child historical moment
  doesn't have an obvious multi-child analog) and deserves a real design pass before
  being built, not just an engineering pass.
- **A per-merge topic/subtitle line showing meaningful content** (e.g. "whichever
  child's topic changed most recently"). Left blank/replaced with a simple structural
  indicator (e.g. a child count) rather than shipping a same-day approximation.
- **A visual indicator for reply/edit-lock silently moving the send target** (a toast
  or flash when it happens). Noted as a nice-to-have, not required.
- **Voice/video calls** through a merged conversation.
- **Cross-merge uniqueness enforcement.** Confirmed not wanted (§4.4) — don't add this
  "to be safe" during reimplementation.

## 9. Open questions carried forward

Flag these to whoever owns product decisions before finalizing a reimplementation —
they were not resolved when this spec was written:

1. **Next-unread/jump priority**: exactly how a merge should be weighted relative to
   real rooms in a "jump to next unread conversation" feature, if the host client has
   one.
2. **The merge-info panel's icon choice** (whatever icon marks the entry point to a
   merge's management panel) had not been confirmed/approved by the product owner as of
   this writing — pick a clear, generic icon during reimplementation and treat it as
   provisional pending review, the same as any other UI icon choice would be.

## 10. Acceptance criteria (what "done" looks like)

A reimplementation should be considered functionally complete against this spec when
all of the following hold for an account with at least one 2+-child merge configured:

- [ ] The merge's children never appear in the flat DM list; the merge appears once,
      correctly sorted by most-recent-activity-across-all-children.
- [ ] Opening the merge shows a single live, correctly time-ordered interleave of every
      child's messages, each carrying a correct source indicator and encryption flag.
- [ ] Scrolling to the top of the merged view loads older history lazily, per child, as
      needed.
- [ ] Sending from the merged composer follows the auto-follow state machine in §6.1
      exactly, including the "your own send counts at trigger time" nuance.
- [ ] Every per-message action (react, reply, edit, delete, retry/cancel send,
      vote/end poll, pin, bookmark, forward, report, view source) operates on that
      message's own child room, never the currently-displayed send target.
- [ ] Reading the merged view sends real per-child read receipts; a read-receipt
      footer reflects all children combined.
- [ ] Typing indicators from every child show in the merged view; outbound typing
      targets only the current send target.
- [ ] A child's own notification rule behaves the same inside the merge as outside it:
      a merged row's badge is the plain sum of what each child's own badge would show
      (no merge-level narrowing of any kind), a child that suppresses its own badge
      contributes nothing to that sum, and the same rule reaches every rolled-up
      "total unread" count in the app — home/overview badges, the next-unread jump, the
      window/tab title's mention-count prefix — consistently, not just visually.
- [ ] Notifications from any child identify as the merge, coalesce per-merge, are gated
      only by the child's own notification rule (never by a mode the merge stores or
      computes), and clicking one opens the merge with the picker locked to the right
      child.
- [ ] Any other hidden-child deep link (permalink, bookmark, search result) redirects
      into the merge the same way — except opening a child directly from its own
      space/folder, which must show it exactly as an unmerged room.
- [ ] Creating, editing (add/remove child, rename, change primary, and setting the
      notification mode — the bulk write to the children's own rules, with its undo,
      and any per-child override), and dissolving (with confirmation) all work with no
      data loss to any real room.
- [ ] A merge auto-dissolves cleanly when edited below 2 children.
- [ ] Every merge setting syncs correctly to a second logged-in device.
- [ ] A different, non-merge-aware Matrix client logged into the same account shows
      every room completely normally, with no visible trace the account uses merges.
