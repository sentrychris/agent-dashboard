import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isSharedLabel, maxSnapshotBytes, readSnapshot } from '../hosted/snapshot.js';
import { createLogReader, readMirrorStatus } from '../server/logs.js';
import { readOpenCode } from '../server/opencode.js';
import { createProjectStore } from '../server/projects.js';
import { buildModel, latestCheckResults } from '../src/data.js';

async function collectProject(project) {
  const [logs, mirror] = await Promise.all([createLogReader()(project.folder), readMirrorStatus(project.folder)]);
  const logCheck = new Date().toISOString();
  let openCode = { status: 'off', checkedAt: null };
  let events = logs.events;
  let approvals = null;
  if (project.openCodeUrl) {
    const taskIds = [...new Set(events.map(({ task_id }) => task_id).filter(Boolean))];
    const open = await readOpenCode({
      url: project.openCodeUrl, directory: project.openCodeDirectory || dirname(project.folder), project: project.name, taskIds,
    }).catch(() => null);
    openCode = { status: !open ? 'unavailable' : open.warning ? 'partial' : 'connected', checkedAt: new Date().toISOString() };
    if (open) {
      events = [...events, ...open.events];
      approvals = open.agents.reduce((total, { approvalCount }) => total + approvalCount, 0);
    }
  }

  events.sort((a, b) => b.recorded_at.localeCompare(a.recorded_at));
  const { tasks } = buildModel(events, []);
  const checks = new Map();
  for (const event of latestCheckResults(events).values()) {
    const { check_id: id, task_id: taskId, status, recorded_at: checkedAt } = event;
    if (!isSharedLabel(id) || (taskId && !isSharedLabel(taskId))) continue;
    const key = JSON.stringify([taskId, id]);
    const prior = checks.get(key);
    // The summary groups taskless results across reporters. Retiring one must not hide another's result.
    if (!prior || (prior.status === 'retired' && status !== 'retired')) checks.set(key, { id, taskId, status, checkedAt });
  }
  return {
    id: project.id,
    name: project.name,
    tasks: tasks.filter(({ id }) => isSharedLabel(id)).map(({ id, status, lastSeen }) => ({ id, status, updatedAt: lastSeen })),
    checks: [...checks.values()],
    approvals,
    sources: {
      logs: { status: logs.error ? 'unavailable' : logs.warnings.length ? 'partial' : 'readable', checkedAt: logCheck },
      openCode,
      mirror: { status: mirror.status, lastSuccessAt: mirror.lastSuccessAt ?? null, intervalSeconds: mirror.intervalSeconds ?? 300 },
    },
  };
}

export async function collectSnapshot(names, settingsFile) {
  const { projects } = await createProjectStore(settingsFile).read();
  const selected = names.map((name) => {
    const matches = projects.filter((project) => project.name === name);
    if (matches.length !== 1) throw new Error('Each configured sync project must match one saved project by name.');
    return matches[0];
  });
  const capturedAt = new Date().toISOString();
  return readSnapshot({ version: 1, capturedAt, projects: await Promise.all(selected.map(collectProject)) });
}

function destination(value) {
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('DASHBOARD_SYNC_URL must be the hosted HTTPS origin.');
  }
  return new URL('/api/sync', url);
}

async function sync(env) {
  if (!env.DASHBOARD_SYNC_URL) throw new Error('Set DASHBOARD_SYNC_URL before syncing.');
  const url = destination(env.DASHBOARD_SYNC_URL);
  const token = env.DASHBOARD_SYNC_TOKEN;
  if (!/^[A-Za-z0-9_-]{32,}$/u.test(token ?? '')) throw new Error('Set a Base64URL DASHBOARD_SYNC_TOKEN of at least 32 characters.');
  const names = [...new Set((env.DASHBOARD_SYNC_PROJECTS ?? '').split(',').map((name) => name.trim()).filter(Boolean))];
  if (!names.length) throw new Error('List the projects to share in DASHBOARD_SYNC_PROJECTS.');

  const snapshot = await collectSnapshot(names);
  const body = JSON.stringify(snapshot);
  if (Buffer.byteLength(body) > maxSnapshotBytes) throw new Error('The snapshot exceeds the hosted size limit.');
  const response = await fetch(url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), body,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`Hosted sync returned HTTP ${response.status}.`);
  if (response.status !== 204) throw new Error('The configured site is not a hosted dashboard sync endpoint.');
  console.log(`Synced ${snapshot.projects.length} project(s) at ${snapshot.capturedAt}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  sync(process.env).catch((error) => {
    console.error(`Sync failed: ${error.message}`);
    process.exitCode = 1;
  });
}
