import type { NotificationView, RoomListItemView } from '#src/generated/protocol';

import { createContext } from 'svelte';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { recordDebugLog } from '#lib/observability/debug-log.svelte.js';
import { watchNativePushMessages } from '#lib/platform/native-notifications.js';
import { mergedRooms, mergeIdForChildRoom, type Merge } from '#lib/rooms/merged-rooms.svelte.js';
import { hasUnread, roomNotifications, type RoomUnread } from '#lib/rooms/unread.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { loadMediaUrl } from '#lib/ui/media-url.js';

import { appendLine, type ConversationLine, summarise } from './conversation';
import { parsePushPayload, webPushValidation } from '#lib/notifications/push-payload.js';
import { enabled, line, tag, title } from './present';
import { retireReadAlerts, retireRoomAlerts } from './retire';
import { playNotificationSound } from './sound';
import { roomTag } from './tag';

export const settingsChanges = $state({ version: 0 });

export const [useNotificationCenter, provideNotificationCenter] =
  createContext<NotificationCenter>();

const AVATAR_SIZE = 96;
const POSTED_RETIRE_DELAY_MS = 1000;
type OpenRoom = (roomId: string, eventId: string | null) => void;

export class NotificationCenter {
  private stopEvents: (() => void) | null = null;
  private stopNativePush: (() => void) | null = null;
  private nativePushGeneration = 0;
  private client: CoreClient | null = null;
  private open: OpenRoom | null = null;
  private reading: string | null = null;
  private readingRooms: readonly string[] = [];
  private retirePosted: ReturnType<typeof setTimeout> | undefined;
  private readRooms: readonly string[] = [];
  private rooms: readonly RoomListItemView[] = [];
  private unreadFor: RoomUnread = roomNotifications;
  /* eslint-disable svelte/prefer-svelte-reactivity -- a write from a notification would subscribe whichever effect is running */
  private readonly pushed = new Map<string, string>();
  private readonly unread = new Set<string>();
  private readonly retired = new Set<string>();
  private readonly invites = new Map<string, boolean>();
  private readonly conversations = new Map<string, ConversationLine[]>();
  private readonly presented = new Map<string, Notification>();
  /* eslint-enable svelte/prefer-svelte-reactivity */

  start(core: CoreClient, open: OpenRoom): void {
    this.stopEvents?.();
    this.stopNativePush?.();
    this.client = core;
    this.open = open;
    this.stopEvents = core.subscribeEvents((event) => {
      if (event.type === 'notification_settings_changed') {
        settingsChanges.version += 1;
        return;
      }
      if (event.type === 'notification') this.present(event.notification);
    });
    const generation = ++this.nativePushGeneration;
    void watchNativePushMessages((message) => {
      const validation = webPushValidation(message.message);
      if (validation !== null) {
        if (message.nativeActivation) return;
        void core.rpc.push
          .ackWebPusher({ app_id: validation.app_id, ack_token: validation.ack_token })
          .catch(failed('acknowledging web pusher'));
        return;
      }
      this.retirePush(message.message);
    })
      .then((stop) => {
        if (generation === this.nativePushGeneration) this.stopNativePush = stop;
        else stop();
      })
      .catch(failed('watching native push'));
  }

  stop(): void {
    this.stopEvents?.();
    this.stopEvents = null;
    this.stopNativePush?.();
    this.stopNativePush = null;
    this.nativePushGeneration += 1;
    clearTimeout(this.retirePosted);
    this.retirePosted = undefined;
    this.readRooms = [];
    this.rooms = [];
    this.pushed.clear();
    this.client = null;
    this.open = null;
    this.reading = null;
    this.readingRooms = [];
    this.unread.clear();
    this.retired.clear();
    this.invites.clear();
    this.conversations.clear();
    this.presented.clear();
  }

  readRoom(roomId: string | null): void {
    this.read(roomId, roomId, roomId === null ? [] : [roomId]);
  }

  // Viewing a merge reads every child at once: their alerts are suppressed and
  // cleared as if each child were the open room.
  readMerge(mergeId: string, roomIds: readonly string[]): void {
    this.read(null, mergeId, roomIds);
  }

  private read(coreRoomId: string | null, key: string | null, roomIds: readonly string[]): void {
    if (this.reading === key && sameRooms(this.readingRooms, roomIds)) return;

    this.reading = key;
    this.readingRooms = [...roomIds];

    void this.client?.rpc.session
      .setReadRoom({ room_id: coreRoomId })
      .catch(failed('setting read room'));
    if (roomIds.length > 0) this.settleAll(roomIds);
  }

  retireRead(rooms: readonly RoomListItemView[], unreadFor: RoomUnread = roomNotifications): void {
    this.rooms = rooms;
    this.unreadFor = unreadFor;
    // eslint-disable-next-line svelte/prefer-svelte-reactivity -- collected for one batched retire, never rendered
    const settled = new Set<string>();
    for (const [roomId, appeared] of this.invites) {
      const room = rooms.find((item) => item.room_id === roomId);
      if (room?.state === 'invited') {
        this.invites.set(roomId, true);
      } else if (room !== undefined || appeared) {
        settled.add(roomId);
      }
    }

    const read: string[] = [];
    for (const room of rooms) {
      if (room.state === 'invited') continue;
      if (hasUnread(unreadFor(room))) {
        this.unread.add(room.room_id);
        this.retired.delete(room.room_id);
        this.pushed.delete(room.room_id);
        continue;
      }

      read.push(room.room_id);
      this.unread.delete(room.room_id);
      if (this.readThrough(room, this.pushed.get(room.room_id))) {
        this.pushed.delete(room.room_id);
        settled.add(room.room_id);
        continue;
      }
      if (this.retired.has(room.room_id)) continue;
      settled.add(room.room_id);
    }

    this.settleAll([...settled]);
    if (preferences.clearNotificationsOnRead) this.retirePostedAlerts(read);
  }

  private retirePostedAlerts(roomIds: readonly string[]): void {
    this.readRooms = roomIds;
    this.retirePosted ??= setTimeout(() => {
      this.retirePosted = undefined;
      const userId = this.client?.session?.user_id;
      if (userId === undefined) return;
      void retireReadAlerts(userId, this.readRooms).catch(failed('retiring read alerts'));
    }, POSTED_RETIRE_DELAY_MS);
  }

  private settle(roomId: string): void {
    this.settleAll([roomId]);
  }

  private settleAll(roomIds: readonly string[]): void {
    if (preferences.clearNotificationsOnRead) this.retireAll(roomIds);
    else for (const roomId of roomIds) this.forget(roomId);
  }

  private forget(roomId: string): void {
    this.unread.delete(roomId);
    this.retired.add(roomId);
    this.invites.delete(roomId);
    this.conversations.delete(roomId);
  }

  private retire(roomId: string): void {
    this.retireAll([roomId]);
  }

  // A merge's shared notification is dismissed with the same batch, unless a
  // sibling child still has unread messages.
  private dismissMergeAlerts(roomIds: readonly string[]): void {
    for (const roomId of roomIds) {
      const mergeId = mergeIdForChildRoom(mergedRooms.merges, roomId);
      if (mergeId === null) continue;
      const merge = mergedRooms.merges[mergeId];
      const siblingUnread = merge.children.some(
        (child) => child.roomId !== roomId && this.unread.has(child.roomId)
      );
      if (siblingUnread) continue;
      this.conversations.delete(mergeId);
      this.presented.get(mergeId)?.close();
      this.presented.delete(mergeId);
    }
  }

  private retireAll(roomIds: readonly string[]): void {
    if (roomIds.length === 0) return;
    for (const roomId of roomIds) {
      this.forget(roomId);
      this.presented.get(roomId)?.close();
      this.presented.delete(roomId);
    }
    this.dismissMergeAlerts(roomIds);


    const userId = this.client?.session?.user_id;
    if (userId === undefined) return;
    void retireRoomAlerts(userId, roomIds).catch(failed('retiring room alerts'));
  }

  private identityKeyFor(roomId: string): string {
    // A hidden child resolves to its merge id; a real room resolves to itself.
    return mergeIdForChildRoom(mergedRooms.merges, roomId) ?? roomId;
  }

  present(view: NotificationView): void {
    this.retired.delete(view.room_id);
    if (view.event_id === null) {
      this.invites.set(view.room_id, this.invites.get(view.room_id) ?? false);
    } else {
      this.unread.add(view.room_id);
    }

    const key = this.identityKeyFor(view.room_id);
    const merge = key === view.room_id ? null : (mergedRooms.merges[key] ?? null);
    // A merge's own mute/mentions mode is client-side only, so no push rule covers it.
    if (merge?.notifications === 'mute') return;
    if (merge?.notifications === 'mentions' && !view.mention) return;

    const standing = this.conversations.get(key) ?? [];
    const lines = appendLine(standing, line(view));
    this.conversations.set(key, lines);

    const allowed = soundsAllowed();
    const chime = view.noisy !== false && preferences.notificationSounds && allowed;
    recordDebugLog('debug', 'notification', 'sound', chime ? 'chime' : 'silent', {
      noisy: view.noisy,
      sounds: preferences.notificationSounds,
      allowed,
      mention: view.mention,
      direct: view.is_direct,
      encrypted: view.encrypted,
    });
    if (chime) {
      void playNotificationSound('notification').catch((error: unknown) => {
        console.warn('[sable notification sound] failed', error);
      });
    }

    if (!enabled() || this.reading === view.room_id || this.readingRooms.includes(view.room_id)) {
      return;
    }

    void this.show(view, lines, merge, key);
  }

  private retirePush(raw: string): void {
    const notification = parsePushPayload(raw);
    if (!notification || notification.room_id === null) return;
    const roomId = notification.room_id;
    const userId = notification.user_id;
    if (userId !== null && userId !== this.client?.session?.user_id) {
      if (notification.unread === 0) {
        void retireRoomAlerts(userId, [roomId]).catch(failed('retiring room alerts'));
      }
      return;
    }
    if (
      notification.unread === 0 ||
      this.reading === roomId ||
      this.readingRooms.includes(roomId)
    ) {
      this.retire(roomId);
      return;
    }
    if (notification.event_id === null) return;

    const room = this.rooms.find((item) => item.room_id === roomId);
    if (room !== undefined && this.readThrough(room, notification.event_id)) this.settle(roomId);
    else this.pushed.set(roomId, notification.event_id);
  }

  private readThrough(room: RoomListItemView, eventId: string | undefined): boolean {
    return (
      eventId !== undefined &&
      room.latest_event?.event_id === eventId &&
      !hasUnread(this.unreadFor(room))
    );
  }

  private async show(
    view: NotificationView,
    lines: readonly ConversationLine[],
    merge: { name: string; primary: string } | null,
    key: string
  ): Promise<void> {
    const core = this.client;
    const open = this.open;
    if (core === null || open === null) return;

    const heading = merge ? merge.name : title(view);
    const options = {
      body: summarise(lines),
      tag: merge ? roomTag(view.user_id, key) : tag(view),
      icon: merge ? await this.mergeAvatar(core, merge) : await avatar(core, view),
      silent: true,
    };
    let notification: Notification;
    try {
      notification = new Notification(heading, options);
    } catch {
      await showFromWorker(heading, {
        ...options,
        data: { roomId: view.room_id, userId: view.user_id, eventId: view.event_id },
      });
      return;
    }

    notification.addEventListener('click', () => {
      globalThis.focus();
      notification.close();
      // Still the real child room/event: the router redirects a hidden child to its merge.
      open(view.room_id, view.event_id);
    });
    notification.addEventListener('close', () => {
      if (this.presented.get(key) === notification) this.presented.delete(key);
    });

    this.presented.set(key, notification);
  }

  private async mergeAvatar(
    core: CoreClient,
    merge: { name: string; primary: string }
  ): Promise<string> {
    const primary = this.rooms.find((room) => room.room_id === merge.primary);
    const source = primary?.avatar_url ?? null;
    if (source === null) return FALLBACK_ICON;

    return loadMediaUrl(core, source, AVATAR_SIZE, AVATAR_SIZE).catch(() => FALLBACK_ICON);
  }
}

async function avatar(core: CoreClient, view: NotificationView): Promise<string> {
  const source = view.room_avatar_url ?? view.sender_avatar_url;
  if (source === null) return FALLBACK_ICON;

  return loadMediaUrl(core, source, AVATAR_SIZE, AVATAR_SIZE).catch((error: unknown) => {
    failed('loading notification avatar')(error);
    return FALLBACK_ICON;
  });
}

async function showFromWorker(title: string, options: NotificationOptions): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration();
  await registration?.showNotification(title, options);
}

const FALLBACK_ICON = '/favicon.png';

function failed(what: string): (error: unknown) => void {
  return (error) => {
    console.debug(`[sable notifications] ${what} failed`, error);
  };
}

function soundsAllowed(): boolean {
  if (preferences.backgroundNotificationSounds) return true;
  return typeof document !== 'undefined' && document.hasFocus();
}

function sameRooms(current: readonly string[], next: readonly string[]): boolean {
  return current.length === next.length && next.every((roomId) => current.includes(roomId));
}
