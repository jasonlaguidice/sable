import type { NotificationView, RoomSummary } from '#src/generated/protocol';

import { createContext } from 'svelte';

import type { CoreClient } from '#lib/core/client.svelte.js';
import { watchNativePushMessages } from '#lib/platform/native-notifications.js';
import { mergedRooms, mergeIdForChildRoom } from '#lib/rooms/merged-rooms.svelte.js';
import { hasUnread, roomNotifications, type RoomUnread } from '#lib/rooms/unread.js';
import { preferences } from '#lib/settings/preferences.svelte.js';
import { loadMediaUrl } from '#lib/ui/media-url.js';

import { appendLine, type ConversationLine, summarise } from './conversation';
import { parsePushPayload, webPushValidation } from './push-payload';
import { enabled, line, tag, title } from './present';
import { retireRoomAlerts } from './retire';
import { playNotificationSound } from './sound';
import { roomTag } from './tag';

export const settingsChanges = $state({ version: 0 });

export const [useNotificationCenter, provideNotificationCenter] =
  createContext<NotificationCenter>();

const AVATAR_SIZE = 96;
type OpenRoom = (roomId: string, eventId: string | null) => void;

export class NotificationCenter {
  private stopEvents: (() => void) | null = null;
  private stopNativePush: (() => void) | null = null;
  private nativePushGeneration = 0;
  private client: CoreClient | null = null;
  private open: OpenRoom | null = null;
  private roomsLive: () => readonly RoomSummary[] = () => [];
  private reading: string | null = null;
  private readingRooms: readonly string[] = [];
  /* eslint-disable svelte/prefer-svelte-reactivity -- a write from a notification would subscribe whichever effect is running */
  private readonly unread = new Set<string>();
  private readonly retired = new Set<string>();
  private readonly invites = new Map<string, boolean>();
  // Keyed by identity (identityKeyFor below) instead of room id
  private readonly conversations = new Map<string, ConversationLine[]>();
  private readonly presented = new Map<string, Notification>();
  /* eslint-enable svelte/prefer-svelte-reactivity */

  // rooms resolves a merge's own avatar for the notification-identity override
  start(core: CoreClient, open: OpenRoom, rooms: () => readonly RoomSummary[] = () => []): void {
    this.stopEvents?.();
    this.stopNativePush?.();
    this.client = core;
    this.open = open;
    this.roomsLive = rooms;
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
        void core.commands
          .ackWebPusher(validation.appId, validation.ackToken)
          .catch(() => undefined);
        return;
      }
      this.retirePush(message.message);
    })
      .then((stop) => {
        if (generation === this.nativePushGeneration) this.stopNativePush = stop;
        else stop();
      })
      .catch(() => undefined);
  }

  stop(): void {
    this.stopEvents?.();
    this.stopEvents = null;
    this.stopNativePush?.();
    this.stopNativePush = null;
    this.nativePushGeneration += 1;
    this.client = null;
    this.open = null;
    this.roomsLive = () => [];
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

  // Viewing a merge reads every child at once: their alerts are suppressed
  // and cleared exactly as if each child were the open room.
  readMerge(mergeId: string, roomIds: readonly string[]): void {
    this.read(null, mergeId, roomIds);
  }

  private read(coreRoomId: string | null, key: string | null, roomIds: readonly string[]): void {
    if (this.reading === key && sameRooms(this.readingRooms, roomIds)) return;
    this.reading = key;
    this.readingRooms = [...roomIds];

    void this.client?.commands.setReadRoom(coreRoomId).catch(() => undefined);
    if (!preferences.clearNotificationsOnRead) return;
    for (const roomId of roomIds) this.retire(roomId);
    if (key !== null) this.dismiss(key);
  }

  retireRead(rooms: readonly RoomSummary[], unreadFor: RoomUnread = roomNotifications): void {
    if (!preferences.clearNotificationsOnRead) return;

    for (const [roomId, appeared] of this.invites) {
      const room = rooms.find((item) => item.room_id === roomId);
      if (room?.state === 'invited') {
        this.invites.set(roomId, true);
      } else if (room !== undefined || appeared) {
        this.retire(roomId);
      }
    }

    for (const room of rooms) {
      if (room.state === 'invited') continue;
      if (hasUnread(unreadFor(room))) {
        this.unread.add(room.room_id);
        this.retired.delete(room.room_id);
        continue;
      }

      this.unread.delete(room.room_id);
      if (this.retired.has(room.room_id)) continue;
      this.retire(room.room_id);
    }
  }

  private retire(roomId: string): void {
    this.unread.delete(roomId);
    this.retired.add(roomId);
    this.invites.delete(roomId);

    // Background alert dismissal fires for the room that just caught up,
    // whatever merge it belongs to.
    const userId = this.client?.session?.user_id;
    if (userId !== undefined) void retireRoomAlerts(userId, roomId).catch(() => undefined);

    // A merge's shared notification shouldn't disappear while a sibling
    // child still has unread messages.
    const mergeId = mergeIdForChildRoom(mergedRooms.merges, roomId);
    if (mergeId !== null) {
      const merge = mergedRooms.merges[mergeId];
      const siblingStillUnread = merge.children.some((child) => {
        if (child.roomId === roomId) return false;
        const sibling = this.roomsLive().find((candidate) => candidate.room_id === child.roomId);
        return (sibling?.unread ?? 0) > 0;
      });
      if (siblingStillUnread) return;
    }

    this.dismiss(mergeId ?? roomId);
  }

  private dismiss(key: string): void {
    this.conversations.delete(key);
    this.presented.get(key)?.close();
    this.presented.delete(key);
  }

  present(view: NotificationView): void {
    if (this.readingRooms.includes(view.room_id)) return;
    this.retired.delete(view.room_id);

    const key = this.identityKeyFor(view.room_id);
    const merge = key === view.room_id ? null : (mergedRooms.merges[key] ?? null);

    // A merge's own mute/mentions mode is client-side only so no push rule
    if (merge?.notifications === 'mute') return;
    if (merge?.notifications === 'mentions' && !view.mention) return;

    if (view.event_id === null) {
      this.invites.set(view.room_id, this.invites.get(view.room_id) ?? false);
    } else {
      this.unread.add(view.room_id);
    }

    const standing = this.conversations.get(key) ?? [];
    const lines = appendLine(standing, line(view));
    this.conversations.set(key, lines);

    const quiet = preferences.notifyOnce && standing.length > 0;
    if (view.noisy !== false && preferences.notificationSounds && !quiet && soundsAllowed()) {
      void playNotificationSound().catch(() => undefined);
    }

    if (!enabled()) return;

    void this.show(view, lines, merge, key);
  }

  private retirePush(raw: string): void {
    const notification = parsePushPayload(raw)?.notification;
    if (notification?.room_id === undefined) return;
    if (notification.counts?.unread === 0 || this.readingRooms.includes(notification.room_id)) {
      this.retire(notification.room_id);
    }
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

    const notification = new Notification(merge ? merge.name : title(view), {
      body: summarise(lines),
      tag: merge ? roomTag(view.user_id, key) : tag(view),
      icon: merge ? await this.mergeAvatar(core, merge) : await avatar(core, view),
      silent: true,
    });

    notification.addEventListener('click', () => {
      globalThis.focus();
      notification.close();
      // Still the real child room/event. RoomOrForumPage's own routing
      // gate already redirects a hidden-child navigation to its merge.
      open(view.room_id, view.event_id);
    });
    notification.addEventListener('close', () => {
      if (this.presented.get(key) === notification) this.presented.delete(key);
    });

    this.presented.set(key, notification);
  }

  // A real room id resolves to itself; a hidden child resolves to its
  // merge's id instead.
  private identityKeyFor(roomId: string): string {
    return mergeIdForChildRoom(mergedRooms.merges, roomId) ?? roomId;
  }

  // A merge's avatar is its primary child's own avatar. roomsLive() is the
  // already-live RoomList, not a new command.
  private async mergeAvatar(
    core: CoreClient,
    merge: { name: string; primary: string }
  ): Promise<string> {
    const primary = this.roomsLive().find((room) => room.room_id === merge.primary);
    const source = primary?.avatar_url ?? null;
    if (source === null) return FALLBACK_ICON;

    return loadMediaUrl(core, source, AVATAR_SIZE, AVATAR_SIZE).catch(() => FALLBACK_ICON);
  }
}

async function avatar(core: CoreClient, view: NotificationView): Promise<string> {
  const source = view.room_avatar_url ?? view.sender_avatar_url;
  if (source === null) return FALLBACK_ICON;

  return loadMediaUrl(core, source, AVATAR_SIZE, AVATAR_SIZE).catch(() => FALLBACK_ICON);
}

const FALLBACK_ICON = '/favicon.png';

function sameRooms(current: readonly string[], next: readonly string[]): boolean {
  return current.length === next.length && next.every((roomId) => current.includes(roomId));
}

function soundsAllowed(): boolean {
  if (preferences.backgroundNotificationSounds) return true;
  return typeof document !== 'undefined' && document.hasFocus();
}
