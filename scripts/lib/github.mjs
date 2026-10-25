const trim = (value) => value.replace(/\/+$/, '');

export const server = trim(process.env.GITHUB_SERVER_URL ?? 'https://github.com');
export const repository = process.env.GITHUB_REPOSITORY ?? 'jasonlaguidice/sable';

// GITHUB_API_URL and GITHUB_UPLOADS_URL keep the REST endpoints replaceable in
// tests; on GitHub Actions both already exist with these default values.
const api = trim(process.env.GITHUB_API_URL ?? 'https://api.github.com');
const uploads = trim(process.env.GITHUB_UPLOADS_URL ?? 'https://uploads.github.com');

export const apiUrl = (path) => `${api}/repos/${repository}${path}`;
export const uploadsUrl = (path) => `${uploads}/repos/${repository}${path}`;

export async function github(
  method,
  path,
  { json, body, allow404 = false, headers = {}, raw = false } = {}
) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is required');
  const response = await fetch(path.startsWith('http') ? path : apiUrl(path), {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...headers,
      ...(json !== undefined && { 'Content-Type': 'application/json' }),
    },
    // Node needs `duplex` for every streaming body: files, manifests and raw downloads.
    duplex: 'half',
    ...(json === undefined ? body && { body } : { body: JSON.stringify(json) }),
  });
  if (response.status === 404 && allow404) return undefined;
  if (!response.ok) {
    throw new Error(`${method} ${path} failed: ${response.status} ${await response.text()}`);
  }
  if (raw) return response;
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
}
