import { isTauri } from '@tauri-apps/api/core';
import { type as osType } from '@tauri-apps/plugin-os';

import { electronBridge } from './electron.js';

export interface AvailableUpdate {
  version: string;
  notes: string | undefined;
  /** Downloads and stages the update; `relaunchApp` is what applies it. */
  install: (onProgress: (percent: number) => void) => Promise<void>;
}

type UpdateListener = (update: AvailableUpdate) => void;
const listeners = new Set<UpdateListener>();

export function subscribeToUpdates(listener: UpdateListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function supportsAutoUpdate(): boolean {
  return updatePlatform() === 'desktop' && window.__SABLE_AUTO_UPDATE__ !== false;
}

export function supportsDesktopUpdateChecks(): boolean {
  const platform = electronBridge()?.platform;
  return supportsAutoUpdate() || platform === 'linux' || platform === 'freebsd';
}

export function updatePlatform(): 'desktop' | 'mobile' | 'web' {
  if (electronBridge()) return 'desktop';
  if (!isTauri()) return 'web';
  const os = osType();
  return os === 'android' || os === 'ios' ? 'mobile' : 'desktop';
}

const NIGHTLY_MARKER = '-nightly.';

function versionParts(value: string): number[] | null {
  const parts = value.replace(/^v/u, '').split('-')[0].split('.');
  if (parts.length > 3 || parts.some((part) => !/^\d+$/u.test(part))) return null;
  return [Number(parts[0]), Number(parts[1] || 0), Number(parts[2] || 0)];
}

/** The build stamp of a nightly such as `2.1.7-nightly.261026160544.abc123`. */
function nightlyStamp(value: string): number | null {
  const at = value.indexOf(NIGHTLY_MARKER);
  if (at < 0) return null;
  const stamp = value.slice(at + NIGHTLY_MARKER.length).split('.')[0];
  return /^\d+$/u.test(stamp) ? Number(stamp) : null;
}

function isNewerVersion(candidate: string, current: string): boolean {
  const candidateParts = versionParts(candidate);
  const currentParts = versionParts(current);
  if (!candidateParts || !currentParts) return false;
  for (let index = 0; index < candidateParts.length; index += 1) {
    const part = candidateParts[index];
    const currentPart = currentParts[index] ?? 0;
    if (part !== currentPart) return part > currentPart;
  }
  const candidateStamp = nightlyStamp(candidate);
  const currentStamp = nightlyStamp(current);
  if (candidateStamp !== null && currentStamp !== null) return candidateStamp > currentStamp;
  // A release outranks the nightlies that lead up to it.
  return candidateStamp === null && currentStamp !== null;
}

export interface MobileUpdate {
  version: string;
  url: string;
}

function manifestUrl(current: string): string {
  const base = import.meta.env.VITE_SABLE_UPDATE_BASE_URL;
  if (!base) throw new Error('This build has no update location');
  const channel = current.includes(NIGHTLY_MARKER) ? 'nightly' : 'latest';
  return `${base.replace(/\/+$/u, '')}/${channel}/latest.json`;
}

export async function checkForMobileUpdate(): Promise<MobileUpdate | null> {
  const current = import.meta.env.VITE_APP_VERSION;
  if (!current || current === 'dev') return null;

  const response = await fetch(manifestUrl(current), { cache: 'no-store' });
  if (!response.ok) throw new Error(`Update manifest request failed: ${response.status}`);
  const manifest: unknown = await response.json();
  if (typeof manifest !== 'object' || manifest === null) return null;
  const { version, url } = manifest as { version?: unknown; url?: unknown };
  if (typeof version !== 'string' || typeof url !== 'string') return null;
  return isNewerVersion(version, current) ? { version, url } : null;
}

export async function checkForPackagedUpdate(): Promise<string | null> {
  const current = import.meta.env.VITE_APP_VERSION;
  const latest = await electronBridge()?.latestVersion();
  return current && latest && isNewerVersion(latest, current) ? latest : null;
}

export async function checkForUpdate(): Promise<AvailableUpdate | null> {
  if (!supportsAutoUpdate()) return null;

  const electron = electronBridge();
  if (!electron) return null;
  const found = await electron.checkForUpdate();
  if (!found) return null;
  const available: AvailableUpdate = {
    ...found,
    install: (onProgress) => electron.downloadUpdate(onProgress),
  };
  for (const listener of listeners) listener(available);
  return available;
}

export async function relaunchApp(): Promise<void> {
  await electronBridge()?.installUpdate();
}
