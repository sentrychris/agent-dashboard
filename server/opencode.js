import { Service } from '@opencode/client/service';
import { handoffTaskLabel, parseHandoffPrompt } from '../src/opencode-draft.js';

const recentMessageLimit = 30;
const subagentOpening = 'You are a subagent spawned by another session.\n';
const promptDeliveryGraceMs = 5000;

export function normalizeOpenCodeUrl(value) {
  const url = new URL(value);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (!local || !['http:', 'https:'].includes(url.protocol) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Use a loopback OpenCode URL such as http://127.0.0.1:4096.');
  }
  return url.origin;
}

async function requestHeaders(url) {
  const authorization = process.env.DASHBOARD_OPENCODE_AUTHORIZATION;
  if (authorization) return { Accept: 'application/json', Authorization: authorization };

  const endpoint = await Service.discover().catch(() => null);
  if (endpoint && new URL(endpoint.url).origin === url) {
    return { Accept: 'application/json', ...Service.headers(endpoint) };
  }
  return { Accept: 'application/json' };
}

function taskMatcher(taskIds) {
  const known = new Map(taskIds.map((id) => [id.toLowerCase(), id]));
  const handoffLabels = new Map(taskIds.map((id) => [handoffTaskLabel(id).toLowerCase(), id]));
  const candidates = [...known.keys()].filter((id) => /[\p{L}\p{N}]/u.test(id))
    .sort((a, b) => b.length - a.length)
    .map((id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const token = '[\\p{L}\\p{M}\\p{N}_-]';
  const pattern = candidates.length ? new RegExp(`(?<!${token})(?:${candidates.join('|')})(?!${token})`, 'u') : null;
  return (session, handoffTask) => {
    const metadataTask = explicitTaskId(session);
    if (metadataTask) return known.get(metadataTask.toLowerCase()) ?? metadataTask;
    if (handoffTask) return known.get(handoffTask.toLowerCase()) ?? handoffLabels.get(handoffTask.toLowerCase()) ?? handoffTask;
    const match = pattern && typeof session.title === 'string' ? session.title.toLowerCase().match(pattern)?.[0] : null;
    return match ? known.get(match) : null;
  };
}

function explicitTaskId(session) {
  const task = session.metadata?.task_id;
  return typeof task === 'string' ? task.trim() : '';
}

function delegatedInputs(session, messages, firstUserMessage, parentMessages) {
  const delegated = new Set();
  if (!session.parentID) return delegated;

  // OpenCode prefixes the initial prompt when its subagent tool creates a child.
  if (firstUserMessage?.text?.startsWith(subagentOpening)) delegated.add(firstUserMessage.id);
  const inputs = messages.filter(({ type }) => type === 'user').reverse();
  for (const message of parentMessages) {
    if (message.type !== 'assistant') continue;
    for (const part of message.content ?? []) {
      if (part.type !== 'tool' || part.name !== 'subagent' || part.state?.input?.sessionID !== session.id ||
          !['running', 'completed'].includes(part.state.status)) continue;
      const { prompt } = part.state.input;
      const started = part.time?.ran ?? part.time?.created;
      if (typeof prompt !== 'string' || !Number.isFinite(started)) continue;
      const finished = part.time?.completed ?? started;
      const input = inputs.find((item) => !delegated.has(item.id) && item.text === prompt &&
        item.time?.created >= started && item.time.created <= finished + promptDeliveryGraceMs);
      if (input) delegated.add(input.id);
    }
  }
  return delegated;
}

function sessionEvents(session, messages, project, taskId, firstUserMessage, parent) {
  const from = `opencode:${session.id}`;
  const events = [];
  const delegated = delegatedInputs(session, messages, firstUserMessage, parent?.messages ?? []);
  const parentPeer = session.parentID ? { id: `opencode:${session.parentID}`, name: parent?.agent.name ?? 'Parent session' } : undefined;
  // An omitted peer is the user of a top-level session; null is unconfirmed input in a child.
  let peer = parentPeer ? null : undefined;
  function add(id, millis, type, text, sender, recipient, kind, messagePeer) {
    if (!text?.trim() || !Number.isFinite(millis)) return;
    events.push({
      id: `opencode:${session.id}:${id}`,
      recorded_at: new Date(millis).toISOString(),
      project, source: 'opencode', type, task_id: taskId,
      from: sender, to: recipient, status: null, text, text_kind: kind, file: null,
      ...(messagePeer !== undefined && { session_peer: messagePeer }),
    });
  }

  for (const message of messages.toReversed()) {
    const created = message.time?.created;
    if (message.type === 'user') {
      if (parentPeer) peer = delegated.has(message.id) ? parentPeer : null;
      add(message.id, created, 'agent_message', message.text, null, from, 'verbatim', peer);
    } else if (message.type === 'assistant') {
      const content = Array.isArray(message.content) ? message.content : [];
      const text = content.filter((part) => part.type === 'text').map((part) => part.text).join('\n\n');
      add(message.id, message.time?.completed ?? created, 'agent_message', text, from, null, 'verbatim', peer);
      for (const part of content.filter((entry) => entry.type === 'tool')) {
        const status = part.state?.status;
        const summary = status ? `${part.name} · ${status}` : part.name;
        add(`${message.id}:${part.id}`, part.time?.completed ?? part.time?.created, 'tool_activity', summary, from, null, 'summary');
      }
      if (message.error) {
        const error = typeof message.error.data?.message === 'string' ? message.error.data.message : 'The session reported an error.';
        add(`${message.id}:error`, message.time?.completed ?? created, 'error', error, from, null, 'summary');
      }
    } else if (message.type === 'shell') {
      add(message.id, message.time?.completed ?? created, 'tool_activity',
        `Shell · ${message.status}${typeof message.exit === 'number' ? ` (${message.exit})` : ''}`, from, null, 'summary');
    }
  }

  return events.reverse();
}

export async function readOpenCode({ url, directory, project, taskIds = [], trackHandoffs = false }) {
  const headers = await requestHeaders(url);
  const matchTask = taskMatcher(taskIds);
  async function get(path) {
    const response = await fetch(`${url}${path}`, {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(4000),
    });
    if (response.status === 401) {
      throw new Error('Authentication failed (HTTP 401). Use the exact URL from opencode service status, or set DASHBOARD_OPENCODE_AUTHORIZATION for a separately configured server.');
    }
    if (!response.ok) throw new Error(`OpenCode returned HTTP ${response.status}.`);
    const body = await response.json();
    if (!body || typeof body.data !== 'object' || !body.data) throw new Error('Unexpected OpenCode V2 response.');
    return body.data;
  }

  const query = new URLSearchParams({ directory, archived: 'false', limit: '20', order: 'desc' });
  const [sessions, active] = await Promise.all([get(`/api/session?${query}`), get('/api/session/active')]);
  if (!Array.isArray(sessions) || Array.isArray(active)) throw new Error('Unexpected OpenCode V2 session list.');
  const results = await Promise.all(sessions.map(async (session) => {
    const path = `/api/session/${encodeURIComponent(session.id)}`;
    const running = session.id in active;
    const [messages, permissions] = await Promise.allSettled([
      get(`${path}/message?limit=${recentMessageLimit}&order=desc`),
      get(`${path}/permission`),
    ]);
    const data = messages.status === 'fulfilled' && Array.isArray(messages.value) ? messages.value : [];
    const requests = permissions.status === 'fulfilled' && Array.isArray(permissions.value) ? permissions.value : [];
    const approvalActions = [...new Set(requests.map(({ action }) => action).filter(Boolean))];
    let firstUserMessage = data.findLast((message) => message.type === 'user');
    if ((trackHandoffs || session.parentID || !explicitTaskId(session)) && data.length === recentMessageLimit) {
      // The opening handoff can be older than the dashboard's recent activity window.
      const oldest = await get(`${path}/message?type=user&limit=1&order=asc`).catch(() => []);
      firstUserMessage = oldest[0];
    }
    const handoff = parseHandoffPrompt(firstUserMessage?.text);
    const taskId = matchTask(session, handoff?.taskId);
    const handoffPickup = handoff?.handoffId && taskId && handoffTaskLabel(taskId).toLowerCase() === handoff.taskId.toLowerCase() &&
      Number.isFinite(firstUserMessage?.time?.created)
      ? { id: handoff.handoffId, at: new Date(firstUserMessage.time.created).toISOString() } : null;
    const model = session.model ?? data.find((message) => message.type === 'assistant' && message.model?.id)?.model;
    return {
      agent: {
        id: `opencode:${session.id}`,
        name: session.title || session.agent || 'OpenCode session',
        parentId: session.parentID ? `opencode:${session.parentID}` : null,
        source: 'opencode', taskId, handoffPickup,
        status: requests.length ? 'approval' : running ? 'working' : permissions.status === 'fulfilled' ? 'idle' : 'unknown',
        approvalCount: requests.length, approvalActions,
        model: model?.id ? [model.providerID, model.id].filter(Boolean).join('/') : null,
        thinkingLevel: model?.variant ?? null,
        lastSeen: new Date(session.time.updated).toISOString(),
      },
      session, messages: data, firstUserMessage,
      incomplete: messages.status === 'rejected' || permissions.status === 'rejected',
    };
  }));

  const recent = new Map(results.map((result) => [result.session.id, result]));
  return {
    agents: results.map(({ agent }) => agent),
    events: results.flatMap(({ session, messages, firstUserMessage, agent }) =>
      sessionEvents(session, messages, project, agent.taskId, firstUserMessage, recent.get(session.parentID))),
    warning: results.some(({ incomplete }) => incomplete) ? 'Some OpenCode session details could not be loaded.' : null,
  };
}
