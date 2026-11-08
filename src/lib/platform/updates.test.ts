// @vitest-environment happy-dom

import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isTauri: vi.fn(),
  osType: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({ isTauri: mocks.isTauri }));
vi.mock('@tauri-apps/plugin-os', () => ({ type: mocks.osType }));

beforeEach(() => {
  mocks.isTauri.mockReturnValue(true);
  mocks.osType.mockReturnValue('android');
  vi.stubEnv('VITE_APP_VERSION', '1.2.3');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function load() {
  return import('./updates');
}

const manifestFetch = (manifest: unknown) => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: () => manifest });
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

test.each(['android', 'ios'])(
  'mobile checks its channel manifest on %s without installing anything',
  async (os) => {
    mocks.osType.mockReturnValue(os);
    vi.stubEnv('VITE_SABLE_UPDATE_BASE_URL', 'https://updates.example/file/bucket/');
    const fetch = manifestFetch({ version: '1.3.0', url: 'https://updates.example/sable.apk' });

    const { checkForMobileUpdate, updatePlatform } = await load();

    expect(updatePlatform()).toBe('mobile');
    await expect(checkForMobileUpdate()).resolves.toEqual({
      version: '1.3.0',
      url: 'https://updates.example/sable.apk',
    });
    expect(fetch).toHaveBeenCalledWith('https://updates.example/file/bucket/latest/latest.json', {
      cache: 'no-store',
    });
  }
);

test('mobile reports nothing when the manifest is not newer', async () => {
  vi.stubEnv('VITE_SABLE_UPDATE_BASE_URL', 'https://updates.example');
  manifestFetch({ version: '1.2.2', url: 'https://updates.example/sable.apk' });

  const { checkForMobileUpdate } = await load();

  await expect(checkForMobileUpdate()).resolves.toBeNull();
});

test('a nightly follows the nightly channel and compares build stamps', async () => {
  vi.stubEnv('VITE_SABLE_UPDATE_BASE_URL', 'https://updates.example');
  vi.stubEnv('VITE_APP_VERSION', '2.1.7-nightly.261026060000.aaaaaaaaaaaa');
  const fetch = manifestFetch({
    version: '2.1.7-nightly.261026160000.bbbbbbbbbbbb',
    url: 'https://updates.example/nightly.apk',
  });

  const { checkForMobileUpdate } = await load();

  await expect(checkForMobileUpdate()).resolves.toMatchObject({
    version: '2.1.7-nightly.261026160000.bbbbbbbbbbbb',
  });
  expect(fetch).toHaveBeenCalledWith('https://updates.example/nightly/latest.json', {
    cache: 'no-store',
  });
});

test('the same nightly build is not an update', async () => {
  vi.stubEnv('VITE_SABLE_UPDATE_BASE_URL', 'https://updates.example');
  vi.stubEnv('VITE_APP_VERSION', '2.1.7-nightly.261026160000.bbbbbbbbbbbb');
  manifestFetch({
    version: '2.1.7-nightly.261026160000.bbbbbbbbbbbb',
    url: 'https://updates.example/nightly.apk',
  });

  const { checkForMobileUpdate } = await load();

  await expect(checkForMobileUpdate()).resolves.toBeNull();
});

test('a build without an update location cannot check', async () => {
  vi.stubEnv('VITE_SABLE_UPDATE_BASE_URL', '');

  const { checkForMobileUpdate } = await load();

  await expect(checkForMobileUpdate()).rejects.toThrow('no update location');
});

test.each([
  ['1.2.3-nightly.9', '1.2.3-nightly.10', true],
  ['1.2.3-nightly.10', '1.2.3', true],
  ['1.2.3', '1.2.3-nightly.10', false],
  ['1.2.3', 'v1.2.4', true],
  ['1.2.3', '1.2', false],
])('mobile compares %s with %s using SemVer precedence', async (current, latest, newer) => {
  vi.stubEnv('VITE_APP_VERSION', current);
  vi.stubEnv('VITE_SABLE_UPDATE_BASE_URL', 'https://updates.example');
  const url = 'https://updates.example/sable.apk';
  manifestFetch({ version: latest, url });
  const { checkForMobileUpdate } = await load();
  await expect(checkForMobileUpdate()).resolves.toEqual(newer ? { version: latest, url } : null);
});

test.each([
  ['1.2.3', '1.2.4', true],
  ['1.2.3', '1.2.3', false],
  ['1.2.3-nightly.261102101830.g1f8e484fbccb', '1.2.3-nightly.261102225045.g31a82d40d5f4', true],
  ['1.2.3', null, false],
])('a packaged desktop build on %s compares against %s', async (current, latest, newer) => {
  vi.stubEnv('VITE_APP_VERSION', current);
  vi.stubGlobal('sableElectron', { latestVersion: () => Promise.resolve(latest) });

  const { checkForPackagedUpdate } = await load();

  await expect(checkForPackagedUpdate()).resolves.toBe(newer ? latest : null);
});

test.each([
  ['linux', false, true],
  ['darwin', false, false],
  ['win32', true, true],
])('desktop checks on %s with self updates %s are %s', async (platform, automatic, supported) => {
  vi.stubGlobal('sableElectron', { platform });
  vi.stubGlobal('__SABLE_AUTO_UPDATE__', automatic);

  const { supportsDesktopUpdateChecks } = await load();

  expect(supportsDesktopUpdateChecks()).toBe(supported);
});
