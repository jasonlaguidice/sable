# Offline scheduled messages (MSC4140), encrypted and unencrypted

Research only, written 2026-10-24. No code was changed. Goal: scheduled messages leave while every
client is closed, in unencrypted and end-to-end-encrypted rooms, without waiting for the upstream change.

## Summary

- **Unencrypted rooms already work server-side.** `crates/sable-core/src/delayed_events.rs` and
  `scheduled.rs` implement MSC4140 (stable and unstable paths, attachments, list, cancel, send-now).
- **Encrypted rooms are refused** (`RpcError::EncryptedScheduleUnsupported`, `scheduled.rs:131-133`) and
  fall back to a client-side queue (`scheduled-sender.ts`) that only fires while a tab is open. That queue
  also syncs the message body as **plaintext account data**, even for encrypted rooms.
- **The server needs no changes.** The Oracle Synapse is `v1.163.0` with `max_event_delay_duration: 730h`
  and `rc_delayed_event_mgmt` (burst 20, 1/s) already set in `/matrix/synapse/config/homeserver.yaml`.
- **The one missing piece is encrypting the event client-side at scheduling time**, then submitting the
  `m.room.encrypted` payload as the delayed event. MSC4140 has no encryption story of its own.
- **The old Sable (now `SableClient/Sable-Legacy`) did exactly this** in `src/app/utils/delayedEvents.ts`
  (`sendDelayedMessageE2EE`): build a temporary event, `crypto.encryptEvent(event, room)`, then send
  `getWireType()` / `getWireContent()` through the delayed-event API.

## MSC4140 facts (from the proposal text)

| Item                    | Value                                                                                                                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schedule                | `PUT /_matrix/client/v3/rooms/{roomId}/delayed_event/{eventType}/{txnId}`, body `{ delay_ms, content, state_key? }`, returns `{ delay_id }` only (event id is unknown until send) |
| Manage                  | `POST /_matrix/client/v1/delayed_events/{delay_id}/{send,cancel,restart}`, returns `{}`                                                                                           |
| Lookup one              | `GET /_matrix/client/v1/delayed_events/{delay_id}`; bulk listing is MSC4486 (unstable listing only today)                                                                         |
| Feature flags           | `unstable_features`: `org.matrix.msc4140`, later `org.matrix.msc4140.stable`; capability `m.delayed_events` with `max_delay_ms`, `max_scheduled`                                  |
| Errors                  | `M_DELAY_TOO_LARGE` 400, `M_LIMIT_EXCEEDED` 429, `M_FORBIDDEN` 403 (disabled), `M_NOT_FOUND` 404, 409 on conflicting action                                                       |
| Send time               | The server builds the final event from the room state **at send time** (power levels checked then), as if the client sent it                                                      |
| Account deactivation    | Server MUST cancel unsent events                                                                                                                                                  |
| Logout / device removal | Not specified by the MSC. Not verified for Synapse 1.163: test it live (schedule, log the device out, see whether the event still sends)                                          |
| Encryption              | Not addressed. The text only notes that storing a leave event "would still be required due to encryption"                                                                         |

Synapse settings (docs): `max_event_delay_duration` (unset means disabled), `rc_delayed_event_mgmt`
(restart/cancel/view), creation and send are limited by `rc_message`. Synapse 1.157 added a per-user
cap on pending delayed events, so expect `M_LIMIT_EXCEEDED` after N pending (value not documented).

## What the repo does today

- Queue: in-memory `SvelteMap` in `src/lib/composer/scheduled-queue.svelte.ts`, synced by
  `scheduledDocumentFor` in `src/lib/settings/sync-documents.ts` as account data
  `moe.sable.next.scheduled` (not sealed). Entry: `{ id, roomId, body, formatted, dueTs, owner(deviceId), persona? }`.
- Dispatcher: `watchScheduledQueue` (`scheduled-sender.ts`) ticks every 15 s while the app is open
  (`+layout.svelte:775-779`). Anything past due fires on the next open, from the client, late.
- Server path: `messages.schedule`, `schedule_attachment`, `scheduled`, `cancel_scheduled`, `send_scheduled`
  (`crates/sable-core/src/api/messages.rs:839-952`) POST raw content straight to the delayed-event
  endpoints, bypassing the SDK timeline, which is why they cannot encrypt.
- UI: `ScheduleComposer.svelte` (dialog; `blocked` for encrypted rooms unless
  `preferences.scheduleInEncryptedRooms`), `ScheduledMessages.svelte` (list of server + local entries),
  `Conversation.schedule()` (`conversation.svelte.ts:456-522`).
- SDK: matrix-sdk 0.19.1 from the Sable fork (`git.sable.moe/SableClient/matrix-rust-sdk`, rev `d93cafdb`).
  It exposes the ruma delayed-event APIs (already used).

## Encrypted rooms: how it can work

The server cannot encrypt, so the client must produce the ciphertext before scheduling.

1. Ensure a usable outbound Megolm session exists **and has been shared** with every current device in the
   room (member list, one-time key claiming, `share_room_key`, send the to-device requests).
2. Encrypt the plaintext content with `OlmMachine::encrypt_room_event_raw(room_id, event_type, content)`
   (matrix-sdk-crypto, `machine/mod.rs:1225`). It returns the `m.room.encrypted` content.
3. Submit that content to the delayed-event endpoint with event type `m.room.encrypted`.
4. At send time the server delivers it as if the client had sent it. Recipients decrypt with the session
   they received in step 1.

**SDK gap (the main engineering risk).** In 0.19.1 the high-level key-sharing step is private:
`Room::preshare_room_key` and `Room::share_room_key` (`crates/matrix-sdk/src/room/mod.rs:2465, 2508`; the
source has a TODO to expose it) and `Client::olm_machine()` is `pub(crate)`. What is public:

- `Client::base_client()` and `BaseClient::olm_machine()` (already used in `sable-core/src/store_disposal.rs:54`),
- `BaseClient::share_room_key(room_id)` returns the to-device requests, `Client::send_to_device`, and
  `OlmMachine::encrypt_room_event_raw`.

Options, in order of preference:

- **A. Reimplement `preshare_room_key` in sable-core** from the public pieces (members from the state store,
  missing-session claim, `BaseClient::share_room_key`, send each to-device request and mark it sent, discard
  the session on failure like the SDK does), then call `encrypt_room_event_raw`. About 60 lines mirroring the
  SDK; needs a check that `mark_request_as_sent` is reachable (it is on `OlmMachine`).
- **B. Patch the Sable SDK fork** to make `preshare_room_key` plus an `encrypt_raw` helper public, and point
  `Cargo.toml` at the patched rev. Cleaner, but a private fork of a fork to maintain.
- **C. Trick via the timeline:** not viable, the timeline always sends.

## Behaviour and failure modes to design for

- **Key audience is fixed at schedule time.** Devices that join, or add keys, after scheduling cannot
  decrypt it (same limitation the old Sable documented). Someone removed from the room after scheduling
  still holds the session but is no longer sent the event, so the practical leak is small; still, state it.
- **Megolm index.** Each scheduled message uses the next ratchet index of the current session. Later normal
  messages use higher indices; delivery order does not matter to the receivers' replay check (distinct
  index and event id).
- **Session rotation.** Rotating after scheduling does not break it; receivers keep the old session key.
  The message is only lost if the user's own device loses the session before send (it does not need it
  again for sending).
- **Unverified-device policy.** Key sharing happens at schedule time, so a blocked device surfaces as an
  error immediately, not at send time. Good property; show it to the user.
- **Edit.** Cancel the old `delay_id` and schedule a new one (re-encrypt). Old Sable cancelled first and
  then scheduled; scheduling first and cancelling only after it succeeds avoids losing the message if the
  new schedule fails, at the cost of a brief window with both pending.
- **Pending list.** The server returns only ciphertext for encrypted entries. Old Sable shows "Encrypted,
  cancel and resend to edit". Better here: decrypt locally with the stored session
  (`OlmMachine::decrypt_room_event`) or keep a local preview keyed by `delay_id`; decide in design.
- **Attachments.** Upload first; encrypted rooms need an encrypted file (EncryptedFile) with the key inside
  the (then encrypted) event content. `schedule_attachment` exists for unencrypted rooms only.
- **Threads, replies, persona (`PerMessageProfileView`).** Carried in the content; check each survives
  `schedule_room_message`'s content building.
- **Limits.** Handle `M_DELAY_TOO_LARGE` (use capability `max_delay_ms` to cap the picker), `M_LIMIT_EXCEEDED`
  (pending cap), and servers without MSC4140 (`delayed_events_supported`, keep the client-queue fallback).
- **Plaintext in account data.** Resolved by removing the client queue (plan item 5): nothing is written to
  `moe.sable.next.scheduled` any more, and the old entries are cleared on migration.
- **Federation.** The server signs and federates at send time; nothing extra for the client.

## Recommended design and task breakdown

1. **Core: encrypt-at-schedule** in `crates/sable-core/src/scheduled.rs`: option A helper
   `encrypt_for_schedule(room, event_type, content)` (preshare + `encrypt_room_event_raw`); in
   `schedule_room_message` replace the `EncryptedScheduleUnsupported` refusal with this path when the room is
   encrypted. Rust unit tests with the SDK test client; WASM rebuild (~45 min).
2. **Core: attachments in encrypted rooms**: encrypted upload, put the file key in the content, then encrypt.
3. **Protocol/rpc**: expose capability `max_delay_ms`/`max_scheduled` to the UI (`session.delayed_events_supported`
   already exists; extend it). Regenerate `src/generated/protocol.ts`.
4. **UI**: remove the `blocked`/encrypted note path in `ScheduleComposer.svelte`, cap the picker by
   `max_delay_ms`, show key-sharing errors, show pending encrypted entries (decrypted preview).
5. **Remove the client-side queue entirely** (decided 2026-10-24): delete `scheduled-queue.svelte.ts`,
   `scheduled-sender.ts` (and its mount in `+layout.svelte`), `scheduledDocumentFor` and
   `SCHEDULED_ACCOUNT_DATA_TYPE` from `sync-documents.ts` (plus its test), the local half of
   `Conversation.schedule()` / `ScheduledMessages.svelte`, and `preferences.scheduleInEncryptedRooms`. On
   servers without MSC4140 the schedule gesture is simply unavailable (`session.delayed_events_supported`).
6. **Migration**: existing entries in the `moe.sable.next.scheduled` account data are not migrated or sent.
   Show a one-time notice listing undelivered entries if any exist, then clear the account data so no
   plaintext bodies remain on the server.
7. **Tests**: Rust (encrypt, share, failure discard), vitest for the composer/dialog and sender, and a live
   check against the Oracle Synapse (schedule in an encrypted room, close all clients, verify it arrives and
   decrypts on a second device).

## Decisions (2026-10-24)

- **Client-side queue:** discard entirely (plan item 5). A server without MSC4140 cannot schedule.
- **Pending encrypted entries:** ship the "Encrypted, cancel and resend to edit" label first, then decrypted
  previews (next section).
- **How to encrypt at schedule time:** not decided yet, see "SDK PR #6973" below. Recommendation: option A now,
  switch to the SDK API when it reaches the Sable fork.
- **Upstream dependencies:** `b14f075c5` (stable MSC4140 endpoints, #191) is already in `main`. As of 2026-10-24
  no upstream commit touches `scheduled.rs`, `delayed_events.rs` or `ScheduleComposer.svelte`, and the encrypted
  refusal (`scheduled.rs:132`) is unchanged. Nothing needs pulling in first.
- **SDK pinning:** `matrix-sdk*` is not vendored. `Cargo.toml` pins git rev `d93cafdb` of
  `git.sable.moe/SableClient/matrix-rust-sdk` (a fork of upstream 0.19.1), fetched by cargo into
  `~/.cargo/git/checkouts`. Upstream matrix-rust-sdk 0.19.1 (latest release) keeps `preshare_room_key` private
  too, so this is not a version lag. The old Sable used matrix-js-sdk, which exposes `crypto.encryptEvent`.

## SDK PR #6973 (matrix-org/matrix-rust-sdk): delayed events in the SDK

https://github.com/matrix-org/matrix-rust-sdk/pull/6973 "Add support for delayed event (MSC4140)", by
BillCarsonFr, opened 2026-09-03, state as of 2026-10-24: open, no reviews, merge conflicts with SDK `main`,
put back to draft once and then updated for the dedicated `/delayed_event` endpoint.

What it adds: `SendRawMessageLikeEvent::with_delay(Duration)` (turns `Room::send_raw(...)` into a delayed send,
returning a `delay_id` response), `Room::send_delayed_state_event_raw`, `Room::update_delayed_event`
(cancel/restart/send), FFI bindings, and an optional sticky duration (MSC4354). The send path is refactored
into a shared `prepare_message_like_event`, so a delayed event is encrypted exactly like an immediate one
(room key shared, `OlmMachine::encrypt_room_event_raw`). Its docs state the same limits as this document: the
key is shared at scheduling time, a member who joins before the delay elapses cannot decrypt, and restarting the
delay does not re-encrypt. Its description also says the SDK widget driver was not encrypting delayed events in
encrypted rooms.

Why it is not a drop-in for us:

- It is unmerged and conflicting, so it is not in any released SDK (latest is 0.19.1) nor in the Sable fork.
- It imports ruma's `delayed_events::send_delayed_event` module. Our pinned ruma (git rev `62659d6`) only has
  `delayed_message_event`, `delayed_state_event`, `update_delayed_event` and `get_all_delayed_events`
  (`sable-core/src/delayed_events.rs` hand-rolls the stable requests for that reason). Taking the PR means
  bumping ruma as well.
- `Cargo.toml` pins the SDK by git rev from `git.sable.moe/SableClient/matrix-rust-sdk`, not vendored. Using
  the PR means a fork carrying it (Sable's, or our own) plus the ruma bump.

Routes:

- **A (recommended now):** implement the same two steps in sable-core from public APIs
  (`BaseClient::share_room_key` + `Client::send_to_device`, then `OlmMachine::encrypt_room_event_raw`, as the PR's
  `prepare_message_like_event` does), keep the existing hand-rolled delayed requests, and wrap it in one
  `encrypt_for_schedule` function. When the PR lands in the Sable fork, delete that function and call
  `send_raw(...).with_delay(...)`.
- **D:** pin a fork carrying PR #6973 rebased onto the Sable rev, with the ruma bump. Correct long term, but the
  rebase and ruma change are a project of their own.
- **B:** patch the Sable fork to make `preshare_room_key` public. Superseded by the PR.

## Decrypting pending encrypted entries (design note)

The server lists a pending encrypted entry as `m.room.encrypted` with Megolm ciphertext, so the list cannot read
it. Our device can, because it created the outbound session: `create_outbound_group_session` returns an
`(OutboundGroupSession, InboundGroupSession)` pair and the inbound half is stored
(`matrix-sdk-crypto/src/session_manager/group_sessions/mod.rs:278`).

Phase 1 (ships with the feature): show "Encrypted, cancel and resend to edit" for these entries, as the old Sable
did. Cancel and edit work from the `delay_id` alone.

Phase 2 (decrypted previews): for each pending entry, wrap the listed content in a synthetic event envelope
(`room_id`, `sender` = own user id, a placeholder `event_id`, `origin_server_ts` = scheduled time) and call
`OlmMachine::decrypt_room_event` (`machine/mod.rs:2447`) through `BaseClient::olm_machine()`. Points to confirm
with a test before relying on it:

- **Replay protection.** Grepping `decrypt_megolm_events` found no per-message-index (event id, timestamp)
  record in this crypto version, so a preview decrypt should not mark the real event as a replay. If a record is
  kept, the preview would make the real delivery look duplicated on the sender's own device; the fallback is to
  cache the plaintext locally keyed by `delay_id` at schedule time instead of decrypting later.
- **Device scope.** Only the device that scheduled the message holds a matching inbound session until the
  room key reaches the user's other devices; other devices show the Phase 1 label.
- **Edits.** Editing a decrypted preview is cancel plus reschedule (re-encrypt), same as any edit.
- **Privacy.** Previews stay in memory; nothing is written back to account data.

## Sources

- MSC4140 proposal: https://github.com/matrix-org/matrix-spec-proposals/blob/main/proposals/4140-delayed-events-futures.md
- Synapse config docs (`max_event_delay_duration`, `rc_delayed_event_mgmt`): https://element-hq.github.io/synapse/latest/usage/configuration/config_documentation.html
- Old Sable implementation: `SableClient/Sable-Legacy` `src/app/utils/delayedEvents.ts`, `src/app/features/room/RoomInput.tsx`,
  `src/app/features/room/schedule-send/ScheduledMessagesList.tsx`
- matrix-rust-sdk (Sable fork rev `d93cafdb`): `crates/matrix-sdk/src/room/mod.rs`, `crates/matrix-sdk-crypto/src/machine/mod.rs`
- Live server: `/matrix/synapse/config/homeserver.yaml` on the Oracle host (read-only)
