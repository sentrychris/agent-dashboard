import { createHash, timingSafeEqual } from 'node:crypto';
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { maxSnapshotBytes, readSnapshot } from './snapshot.js';

const defaultAssets = fileURLToPath(new URL('../dist-hosted/', import.meta.url));
const defaultLiveAssets = fileURLToPath(new URL('../dist-live/', import.meta.url));
const contentTypes = { html: 'text/html', js: 'text/javascript', css: 'text/css' };
const hash = (value) => createHash('sha256').update(value).digest();

async function openStore(directory) {
  const file = join(directory, 'snapshot.json');
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const text = await readFile(file, 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  let current = null;
  if (text !== null) {
    const { snapshot, receivedAt } = JSON.parse(text);
    if (!Number.isFinite(Date.parse(receivedAt))) throw new Error('Invalid saved snapshot receipt time.');
    current = { snapshot: readSnapshot(snapshot), receivedAt: new Date(receivedAt).toISOString() };
  }
  let priorWrite = Promise.resolve();
  return {
    read: () => current,
    save(snapshot) {
      const write = priorWrite.then(async () => {
        // Retries and slower collectors must not make old data look fresh.
        if (current && snapshot.capturedAt <= current.snapshot.capturedAt) return;
        const next = { snapshot, receivedAt: new Date().toISOString() };
        await writeFile(`${file}.tmp`, JSON.stringify(next), { mode: 0o600 });
        await rename(`${file}.tmp`, file);
        current = next;
      });
      priorWrite = write.catch(() => {});
      return write;
    },
  };
}

function sendHeaders(response, status, type, live = false) {
  const styles = live ? "'self' 'unsafe-inline'" : "'self'";
  response.writeHead(status, {
    'Cache-Control': 'private, no-store',
    'Content-Type': `${type}; charset=utf-8`,
    'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src ${styles}; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'`,
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  });
}

function send(response, status, body = '', type = 'text/plain', live = false) {
  sendHeaders(response, status, type, live);
  response.end(body);
}

async function relayDashboard(request, response, liveToken) {
  const project = new URLSearchParams(request.url.split('?')[1]).get('project');
  if (project && !/^[A-Za-z0-9_-]{1,128}$/u.test(project)) {
    return send(response, 400, JSON.stringify({ error: 'Invalid project.' }), 'application/json');
  }
  const target = new URL('http://127.0.0.1:4319/api/dashboard');
  if (project) target.searchParams.set('project', project);
  const abort = new AbortController();
  response.once('close', () => abort.abort());
  const upstream = await fetch(target, {
    headers: { Authorization: `Bearer ${liveToken}` },
    redirect: 'error',
    signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15000)]),
  }).catch(() => null);
  if (response.destroyed) return;
  if (!upstream?.ok && upstream?.status !== 404) {
    await upstream?.body?.cancel();
    return send(response, 503, JSON.stringify({
      error: 'The live dashboard could not reach your PC. Keep it awake and signed in, or open hosted summaries.',
    }), 'application/json');
  }
  sendHeaders(response, upstream.status, 'application/json');
  await pipeline(Readable.fromWeb(upstream.body), response);
}

async function readUpload(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxSnapshotBytes) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function createHostedServer({
  viewerUser = 'viewer', viewerPassword, syncToken, dataDir, assetsDir = defaultAssets,
  liveToken, liveAssetsDir = defaultLiveAssets,
}) {
  if (!/^[A-Za-z0-9._-]+$/u.test(viewerUser) || (viewerPassword?.length ?? 0) < 24 ||
      !/^[A-Za-z0-9_-]{32,}$/u.test(syncToken ?? '') || viewerPassword === syncToken || !dataDir) {
    throw new Error('Set a viewer password (24+ characters), a separate Base64URL sync token (32+ characters), and a persistent data directory.');
  }
  const viewer = hash(`${viewerUser}:${viewerPassword}`);
  const collector = hash(`Bearer ${syncToken}`);
  if (liveToken && (!/^[A-Za-z0-9_-]{32,}$/u.test(liveToken) || liveToken === syncToken || liveToken === viewerPassword)) {
    throw new Error('Set a separate Base64URL live relay token (32+ characters).');
  }
  await access(join(assetsDir, 'index.html'));
  if (liveToken) await access(join(liveAssetsDir, 'index.html'));
  const store = await openStore(dataDir);

  return createServer({ requestTimeout: 20000, headersTimeout: 10000 }, async (request, response) => {
    const path = request.url?.split('?', 1)[0];
    const auth = request.headers.authorization ?? '';
    try {
      if (path === '/api/sync') {
        if (request.method !== 'POST') return send(response, 405, 'Use POST for sync.');
        if (!timingSafeEqual(hash(auth), collector)) return send(response, 401, 'Sync credential required.');
        if (!/^application\/json(?:\s*;|$)/iu.test(request.headers['content-type'] ?? '')) {
          return send(response, 415, 'Use application/json.');
        }
        const body = Number(request.headers['content-length']) > maxSnapshotBytes ? null : await readUpload(request);
        if (body === null) {
          response.setHeader('Connection', 'close');
          return send(response, 413, 'Snapshot is too large.');
        }
        let snapshot;
        try {
          snapshot = readSnapshot(JSON.parse(body));
          if (Date.parse(snapshot.capturedAt) > Date.now() + 5 * 60 * 1000) throw new Error('Future snapshot.');
        } catch {
          return send(response, 400, 'Invalid hosted snapshot.');
        }
        await store.save(snapshot);
        return send(response, 204);
      }

      const credentials = auth.match(/^Basic ([A-Za-z0-9+/]+={0,2})$/iu)?.[1];
      if (!credentials || !timingSafeEqual(hash(Buffer.from(credentials, 'base64')), viewer)) {
        response.setHeader('WWW-Authenticate', 'Basic realm="Agent Dashboard", charset="UTF-8"');
        return send(response, 401, 'Dashboard sign-in required.');
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') return send(response, 405, 'The hosted dashboard is read-only.');
      if (path === '/api/overview') {
        const snapshot = store.read() ?? { snapshot: null, receivedAt: null };
        return send(response, 200, JSON.stringify({ ...snapshot, liveDashboard: !!liveToken }), 'application/json');
      }
      if (liveToken && path === '/live/api/dashboard' && request.method === 'GET') return await relayDashboard(request, response, liveToken);
      if (liveToken && path === '/live') {
        response.setHeader('Location', `/live/${request.url.slice(path.length)}`);
        return send(response, 308);
      }

      const live = !!liveToken && path?.startsWith('/live/');
      const assetPath = live ? path.slice('/live'.length) : path;
      const asset = assetPath === '/' ? 'index.html'
        : /^\/assets\/[A-Za-z0-9_-]+\.(?:js|css)$/u.test(assetPath ?? '') ? assetPath.slice(1) : null;
      if (!asset) return send(response, 404, 'Not found.');
      const content = await readFile(join(live ? liveAssetsDir : assetsDir, asset)).catch((error) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (!content) return send(response, 404, 'Not found.');
      return send(response, 200, content, contentTypes[asset.split('.').at(-1)], live);
    } catch (error) {
      console.error('Hosted dashboard request failed:', error.code ?? error.name);
      if (!response.headersSent) send(response, 500, 'Dashboard request failed.');
      else response.end();
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { PORT = '8080', DASHBOARD_VIEWER_USER, DASHBOARD_VIEWER_PASSWORD, DASHBOARD_SYNC_TOKEN, DASHBOARD_DATA_DIR } = process.env;
  const port = Number(PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be a valid TCP port.');
  const server = await createHostedServer({
    viewerUser: DASHBOARD_VIEWER_USER, viewerPassword: DASHBOARD_VIEWER_PASSWORD, syncToken: DASHBOARD_SYNC_TOKEN,
    dataDir: DASHBOARD_DATA_DIR && resolve(DASHBOARD_DATA_DIR),
    liveToken: process.env.DASHBOARD_LIVE_TOKEN,
  });
  server.listen(port, '127.0.0.1', () => console.log(`Hosted dashboard listening on 127.0.0.1:${port}.`));
}
