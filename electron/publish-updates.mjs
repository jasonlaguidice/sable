import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

// Use electron-builder's YAML parser.
const require = createRequire(import.meta.url);
const builderRequire = createRequire(require.resolve('electron-builder/package.json'));
const { load, dump } = createRequire(builderRequire.resolve('app-builder-lib/package.json'))(
  'js-yaml'
);

const tag = process.env.TAG;
const version = process.env.VERSION;
const bucket = process.env.B2_BUCKET;
const endpoint = process.env.B2_ENDPOINT;
const publicUrl = process.env.B2_PUBLIC_URL?.replace(/\/+$/u, '');
if (!tag || !version) throw new Error('TAG and VERSION are required');
if (!bucket || !endpoint || !publicUrl) {
  throw new Error('B2_BUCKET, B2_ENDPOINT and B2_PUBLIC_URL are required');
}

const channel = version.includes('-nightly.') ? 'nightly' : 'latest';
const directory = resolve(process.argv[2] ?? join(import.meta.dirname, 'release'));
const files = readdirSync(directory, { withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => entry.name);
const artifacts = files.filter((name) =>
  /\.(deb|rpm|AppImage|tar\.gz|dmg|zip|exe|msi|blockmap)$/.test(name)
);
const manifests = files.filter((name) =>
  new RegExp(`^${channel}(-(mac|linux|linux-arm64))?\\.yml$`).test(name)
);
if (manifests.length === 0) throw new Error(`No ${channel} Electron update manifests found`);

// Installers live in a folder per version so the older ones can be dropped.
const bundleUrl = `${publicUrl}/${channel}/${encodeURIComponent(version)}`;
const artifactUrl = (value) => {
  const name = value.startsWith(`${bundleUrl}/`)
    ? decodeURIComponent(value.slice(bundleUrl.length + 1))
    : value;
  if (!artifacts.includes(name))
    throw new Error(`Update manifest references missing artifact: ${name}`);
  return `${bundleUrl}/${encodeURIComponent(name)}`;
};

for (const name of manifests) {
  const manifest = load(readFileSync(join(directory, name), 'utf8'));
  if (manifest.version !== version) throw new Error(`Unexpected version in ${name}`);
  for (const file of manifest.files) file.url = artifactUrl(file.url);
  if (manifest.path) manifest.path = artifactUrl(manifest.path);
  writeFileSync(join(directory, name), dump(manifest, { lineWidth: -1, noRefs: true }));
}

const region = /^https:\/\/s3\.([^.]+)\./u.exec(endpoint)?.[1];
if (!region) throw new Error(`Cannot read the region from B2_ENDPOINT: ${endpoint}`);
const copy = (file, key, ...options) =>
  execFileSync(
    'aws',
    ['s3', 'cp', file, `s3://${bucket}/${key}`, '--endpoint-url', endpoint, ...options],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        AWS_DEFAULT_REGION: region,
        AWS_REQUEST_CHECKSUM_CALCULATION: 'when_required',
        AWS_RESPONSE_CHECKSUM_VALIDATION: 'when_required',
      },
    }
  );

// Upload installers before publishing their manifests.
for (const name of artifacts) {
  copy(join(directory, name), `${channel}/${version}/${name}`);
}
for (const name of manifests) {
  copy(
    join(directory, name),
    `${channel}/${name}`,
    '--content-type',
    'text/yaml',
    '--cache-control',
    'no-cache'
  );
}

// The versioned release keeps the installers for downloading by hand.
const release = join(import.meta.dirname, '../scripts/ci/github-release.mjs');
execFileSync(
  process.execPath,
  [release, 'upload', ...artifacts.map((name) => join(directory, name))],
  {
    stdio: 'inherit',
  }
);
