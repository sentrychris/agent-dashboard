import { spawn } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createDashboardApi } from '../server/dashboard.js';

const hash = (value) => createHash('sha256').update(value).digest();

export function createLiveRelay({ token, projects, settingsPath }) {
  if (!/^[A-Za-z0-9_-]{32,}$/u.test(token ?? '') || !projects?.length) {
    throw new Error('Set a separate live relay token and list the projects to share.');
  }
  const expected = hash(`Bearer ${token}`);
  const api = createDashboardApi(settingsPath, { sharedProjects: projects });
  return createServer({ requestTimeout: 20000, headersTimeout: 10000 }, (request, response) => {
    if (!timingSafeEqual(hash(request.headers.authorization ?? ''), expected)) return response.writeHead(401).end();
    return api(request, response, () => response.writeHead(404).end());
  });
}

async function connect(env) {
  const target = env.DASHBOARD_LIVE_SSH;
  if (!/^[A-Za-z0-9_-]+@[A-Za-z0-9.-]+$/u.test(target ?? '')) {
    throw new Error('Set DASHBOARD_LIVE_SSH to the existing SSH user and hostname.');
  }
  const projects = (env.DASHBOARD_LIVE_PROJECTS ?? '').split(',').map((name) => name.trim()).filter(Boolean);
  const relay = createLiveRelay({ token: env.DASHBOARD_LIVE_TOKEN, projects });
  relay.listen(0, '127.0.0.1');
  await once(relay, 'listening');
  const tunnel = spawn('ssh', [
    '-N', '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
    '-o', 'ExitOnForwardFailure=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=20',
    '-o', 'ServerAliveCountMax=3', '-o', 'ForwardAgent=no', '-o', 'ForwardX11=no',
    '-R', `127.0.0.1:4319:127.0.0.1:${relay.address().port}`, target,
  ], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
  const stop = () => tunnel.kill();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const [code] = await once(tunnel, 'exit');
    process.exitCode = code ?? 1;
  } finally {
    relay.close();
    relay.closeAllConnections();
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  connect(process.env).catch((error) => {
    console.error(`Live dashboard relay: ${error.message}`);
    process.exitCode = 1;
  });
}
