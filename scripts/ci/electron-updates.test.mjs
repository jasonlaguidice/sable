import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const electronDir = fileURLToPath(new URL('../../electron/', import.meta.url));
const require = createRequire(join(electronDir, 'package.json'));
const builderRequire = createRequire(require.resolve('electron-builder/package.json'));
const { Packager } = builderRequire('app-builder-lib/out/packager');
const { AppInfo } = builderRequire('app-builder-lib/out/appInfo');
const { MacPackager } = builderRequire('app-builder-lib/out/macPackager');
const { LinuxPackager } = builderRequire('app-builder-lib/out/linuxPackager');
const { PublishManager, getAppUpdatePublishConfiguration } = builderRequire(
  'app-builder-lib/out/publish/PublishManager'
);
const { CancellationToken } = builderRequire('builder-util-runtime');
const { Arch } = builderRequire('builder-util');
const { load } = createRequire(builderRequire.resolve('app-builder-lib/package.json'))('js-yaml');
const run = promisify(execFile);

for (const version of ['2.0.3', '2.0.3-nightly.261015175835.07839ca83887']) {
  test(`generates and publishes Electron update metadata for ${version}`, async (t) => {
    const channel = version.includes('-nightly.') ? 'nightly' : 'latest';
    const bucketUrl = 'https://updates.example/file/sable-fork';
    process.env.VITE_SABLE_UPDATE_BASE_URL = bucketUrl;
    const tag = channel === 'nightly' ? `nightly-${version}` : `v${version}`;
    const uploads = [];
    const server = createServer(async (request, response) => {
      try {
        const url = new URL(request.url, 'http://localhost');
        const send = (data, status = 200) => {
          response.writeHead(status, { 'Content-Type': 'application/json' });
          response.end(JSON.stringify(data));
        };
        if (url.pathname.endsWith(`/releases/tags/${tag}`)) {
          send({ id: 1, assets: [] });
        } else if (url.pathname.endsWith('/releases/1/assets')) {
          // GitHub takes the raw application/octet-stream body, not a form.
          const chunks = [];
          for await (const chunk of request) chunks.push(chunk);
          uploads.push({
            name: url.searchParams.get('name'),
            body: Buffer.concat(chunks).toString(),
          });
          send({}, 201);
        } else {
          send({ error: `Unexpected request: ${request.url}` }, 500);
        }
      } catch (error) {
        response.writeHead(500);
        response.end(String(error));
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    for (const platform of ['mac', 'linux']) {
      const directory = await mkdtemp(join(tmpdir(), 'sable-electron-updates-'));
      t.after(() => rm(directory, { recursive: true, force: true }));
      const info = new Packager({
        projectDir: electronDir,
        config: { extraMetadata: { version } },
      });
      t.after(() => info.tempDirManager.cleanup());
      await info.validateConfig();
      assert.ok(info.config.mac.target.includes('zip'));
      info._appInfo = new AppInfo(info, null);
      const packager = platform === 'mac' ? new MacPackager(info) : new LinuxPackager(info);
      const arch = platform === 'mac' ? Arch.arm64 : Arch.x64;
      const publisher = new PublishManager(info, { publish: 'never' }, new CancellationToken());
      const config = await getAppUpdatePublishConfiguration(packager, null, arch, false);
      assert.equal(config.provider, 'generic');
      assert.equal(config.url, `${bucketUrl}/${channel}`);
      const extensions = platform === 'mac' ? ['dmg', 'zip'] : ['AppImage'];
      for (const ext of extensions) {
        const file = join(directory, `Sable Electron-${version}.${ext}`);
        await writeFile(file, `artifact ${ext}`);
        await info.emitArtifactCreated({
          packager,
          target: { name: ext.toLowerCase(), outDir: directory, options: {} },
          file,
          safeArtifactName: `sable-electron.${ext}`,
          arch,
          isWriteUpdateInfo: true,
        });
      }
      await publisher.awaitTasks();
      const name = `${channel}-${platform}.yml`;
      const original = load(await readFile(join(directory, name), 'utf8'));
      assert.equal(original.files.length, extensions.length);
      if (platform === 'mac') assert.match(original.path, /\.zip$/);

      const fakeBin = await mkdtemp(join(tmpdir(), 'sable-fake-aws-'));
      t.after(() => rm(fakeBin, { recursive: true, force: true }));
      const calls = join(fakeBin, 'calls.jsonl');
      const fakeAws = join(fakeBin, 'aws');
      await writeFile(
        fakeAws,
        `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
if (process.env.FAKE_AWS_FAIL) { console.error('upload failed'); process.exit(1); }
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args, body: fs.readFileSync(args[2], 'utf8'), env: { region: process.env.AWS_DEFAULT_REGION } }) + '\\n');
`,
        { mode: 0o755 }
      );
      const published = async () =>
        (await readFile(calls, 'utf8').catch(() => ''))
          .split('\n')
          .filter(Boolean)
          .map((line) => JSON.parse(line));
      const publish = (extra = {}) =>
        run(process.execPath, [join(electronDir, 'publish-updates.mjs'), directory], {
          env: {
            ...process.env,
            ...extra,
            PATH: `${fakeBin}:${process.env.PATH}`,
            GITHUB_API_URL: `${baseUrl}/api`,
            GITHUB_UPLOADS_URL: baseUrl,
            GITHUB_REPOSITORY: 'jasonlaguidice/sable',
            GITHUB_TOKEN: 'test-token',
            B2_BUCKET: 'sable-fork',
            B2_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
            B2_PUBLIC_URL: `${bucketUrl}/`,
            TAG: tag,
            VERSION: version,
          },
        });
      await assert.rejects(publish({ FAKE_AWS_FAIL: '1' }), /upload failed/);
      assert.deepEqual(await published(), []);
      // Retry after the manifest URLs have been rewritten.
      await publish();
      const calls_ = await published();
      const keyOf = (call) => call.args[3].slice('s3://sable-fork/'.length);
      assert.ok(calls_.every((call) => call.env.region === 'us-west-004'));
      assert.ok(
        calls_.every((call) => call.args.includes('https://s3.us-west-004.backblazeb2.com'))
      );
      const manifestCall = calls_.find((call) => keyOf(call) === `${channel}/${name}`);
      const manifest = load(manifestCall.body);
      assert.equal(manifest.version, version);
      for (const file of manifest.files) {
        const url = new URL(file.url);
        assert.ok(
          url.pathname.startsWith(`/file/sable-fork/${channel}/${encodeURIComponent(version)}/`)
        );
        const artifact = decodeURIComponent(url.pathname.split('/').at(-1));
        const index = calls_.findIndex(
          (call) => keyOf(call) === `${channel}/${version}/${artifact}`
        );
        assert.ok(index >= 0 && index < calls_.indexOf(manifestCall));
        assert.equal(file.sha512, createHash('sha512').update(calls_[index].body).digest('base64'));
      }
      assert.equal(manifest.path, manifest.files[0].url);
      assert.deepEqual(
        manifest.files.map((file) => file.sha512),
        original.files.map((file) => file.sha512)
      );
      assert.ok(
        uploads.some((upload) => extensions.some((ext) => upload.name.endsWith(`.${ext}`)))
      );
      assert.ok(uploads.every((upload) => !upload.name.endsWith('.yml')));
    }
  });
}
