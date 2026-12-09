export const taskStates = {
  queued: { label: 'Queued', tone: 'muted' },
  in_progress: { label: 'In progress', tone: 'orange' },
  blocked: { label: 'Blocked', tone: 'red' },
  completed: { label: 'Completed', tone: 'green' },
  failed: { label: 'Failed', tone: 'red' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
  unknown: { label: 'Unknown', tone: 'muted' },
};

export const checkStates = {
  completed: { label: 'Passed', tone: 'green' },
  failed: taskStates.failed,
  retired: { label: 'Retired', tone: 'muted' },
};

export const agentStates = {
  working: { label: 'Working', tone: 'orange' },
  approval: { label: 'Waiting for approval', tone: 'orange' },
  blocked: { label: 'Blocked', tone: 'red' },
  idle: { label: 'Idle', tone: 'muted' },
  inactive: { label: 'Inactive', tone: 'muted' },
  unknown: { label: 'Unknown', tone: 'muted' },
};

export const defaultAgentActivityMinutes = 240;

export function isAgentActive(agent, now, openCodeConnected, activityMinutes = defaultAgentActivityMinutes) {
  if (openCodeConnected && agent.source === 'opencode' &&
      (agent.status === 'working' || agent.status === 'approval')) return true;
  const age = now - Date.parse(agent.lastActivityAt);
  return age >= 0 && age < activityMinutes * 60 * 1000;
}

export const eventTypes = {
  task_assigned: { label: 'Assignment', tone: 'orange' },
  task_status_changed: { label: 'Status update', tone: 'green' },
  agent_message: { label: 'Message', tone: 'blue' },
  tool_activity: { label: 'Tool', tone: 'muted' },
  check_result: { label: 'Check result', tone: 'purple' },
  check_retired: { label: 'Check retired', tone: 'muted' },
  error: { label: 'Error', tone: 'red' },
};

export const taskConversationTypes = new Set(['task_assigned', 'agent_message', 'task_status_changed']);

export function openCodeMessageSession(event) {
  const participant = event.from ?? event.to;
  if (event.type === 'agent_message' && event.source === 'opencode' && !event.file &&
      participant?.startsWith('opencode:')) return participant;
  return null;
}

export function messageThread(event, events) {
  if (event.type !== 'agent_message') return null;

  // Dashboard events arrive newest first; a conversation reads in the opposite order.
  const session = openCodeMessageSession(event);
  if (session) {
    return {
      description: 'Recent messages in this OpenCode session.',
      events: events.filter((item) => openCodeMessageSession(item) === session).reverse(),
    };
  }

  const { from, to, task_id: taskId } = event;
  if (!from || !to || from === to) return null;
  return {
    description: taskId ? 'Messages between these participants on this task.' : 'Messages between these participants without a linked task.',
    events: events.filter((item) => item.type === 'agent_message' && (item.task_id ?? null) === (taskId ?? null) &&
      ((item.from === from && item.to === to) || (item.from === to && item.to === from))).reverse(),
  };
}

export function eventType(type) {
  return Object.hasOwn(eventTypes, type) ? eventTypes[type] : { label: type.replaceAll('_', ' '), tone: 'muted' };
}

const sourceLabels = new Map([
  ['claude-desktop', 'Claude Desktop'],
  ['claude-code-cloud', 'Claude Cloud'],
  ['claude-code', 'Claude Code'],
  ['agent-dashboard', 'Agent Dashboard'],
  ['opencode', 'OpenCode'],
  ['unknown', 'Unconfirmed source'],
]);

export function sourceName(source) {
  return sourceLabels.get(source) ?? source;
}

export function initial(name) {
  return name.split(/[\s_-]+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join('') || '?';
}

export function agentModelLabel(agent) {
  return [agent.model, agent.thinkingLevel].filter(Boolean).join(' · ');
}

const dayFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const timeFormatter = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });

export function timeLabel(value) {
  if (!value) return 'No activity yet';
  const date = new Date(value);
  const time = timeFormatter.format(date);
  return date.toDateString() === new Date().toDateString() ? time : `${dayFormatter.format(date)} · ${time}`;
}

export function latestCheckResults(events) {
  // Like the activity feed, events are ordered newest first.
  const checks = new Map();
  for (const event of events) {
    if (!event.check_id) continue;
    const retired = event.type === 'check_retired';
    if (!retired && (event.type !== 'check_result' || !['failed', 'completed'].includes(event.status))) continue;
    const key = JSON.stringify([event.task_id, event.task_id ? null : event.from, event.check_id]);
    if (!checks.has(key)) checks.set(key, retired ? { ...event, status: 'retired' } : event);
  }
  return checks;
}

export function handoffReports(handoffs, events) {
  const pickedUp = handoffs.filter(({ pickup }) => pickup)
    .sort((a, b) => a.pickup.at.localeCompare(b.pickup.at));
  const reports = new Map();
  for (const [index, handoff] of pickedUp.entries()) {
    const start = handoff.pickup.at;
    const end = pickedUp[index + 1]?.pickup.at;
    const updates = events.filter((event) => event.recorded_at >= start && (!end || event.recorded_at < end));
    const statusReports = updates.filter((event) => event.type === 'task_status_changed');
    reports.set(handoff.id, {
      report: statusReports[0],
      statusReport: statusReports.find((event) => event.status),
      checks: [...latestCheckResults(updates).values()],
    });
  }
  return reports;
}

function newTask(id) {
  return {
    id, owner: null, status: 'unknown', explicitStatus: false,
    summary: '', parentId: null, lastSeen: null, sources: new Set(),
    statusEvent: null, assignment: null, acknowledged: false, report: null,
  };
}

function buildReportedThreads(events) {
  const threads = new Map();
  const threadEdges = [];

  function getThread(id) {
    let thread = threads.get(id);
    if (!thread) {
      thread = {
        id, kind: 'thread', name: threadIdLabel(id), parentId: null, reporter: null,
        source: null, lastSeen: null, events: [],
      };
      threads.set(id, thread);
    }
    return thread;
  }

  // Thread metadata describes the reporter's thread, never the recipient's.
  for (const event of events) {
    if (!event.session_id) continue;
    const thread = getThread(event.session_id);
    thread.lastSeen ??= event.recorded_at;
    thread.source ??= event.source;
    if (!thread.reporter && event.from) {
      thread.reporter = event.from;
      thread.name = `${event.from} · ${thread.name}`;
    }
    if (event.parent_session_id !== thread.id) thread.parentId ??= event.parent_session_id ?? null;
    thread.events.push(event);
  }

  for (const { id: to, parentId: from } of threads.values()) {
    if (!from) continue;
    getThread(from);
    threadEdges.push({ id: JSON.stringify([from, to]), from, to, kind: 'thread', count: 0, assignments: 0 });
  }
  return { threads, threadEdges };
}

export function threadIdLabel(id) {
  return id.length > 19 ? `${id.slice(0, 10)}…${id.slice(-6)}` : id;
}

export function buildModel(events, nativeAgents, handoffs = []) {
  const agents = new Map(nativeAgents.map((agent) => [agent.id, { ...agent, lastActivityAt: agent.lastSeen }]));
  const nativeIds = new Set(agents.keys());
  const tasks = new Map();
  const edges = new Map();

  function addAgent(id, event) {
    if (!id) return;
    const publisher = event.file?.toLowerCase() === `${id.toLowerCase()}.jsonl`;
    const isSender = id === event.from;
    const isReport = isSender && event.type !== 'tool_activity';
    let agent = agents.get(id);
    if (!agent) {
      agent = {
        id, name: id, source: null, lastSeen: null, lastActivityAt: null,
        status: 'unknown', statusSource: 'Log', taskId: null, parentId: null, publisher: false, lastReport: null,
      };
      agents.set(id, agent);
    }
    if (event.recorded_at > (agent.lastSeen ?? '')) agent.lastSeen = event.recorded_at;
    if (isSender && event.recorded_at > (agent.lastActivityAt ?? '')) agent.lastActivityAt = event.recorded_at;
    if (isReport) agent.lastReport = event;
    if (isSender && !nativeIds.has(id) && (event.model || event.thinking_level)) {
      agent.model = event.model ?? null;
      agent.thinkingLevel = event.thinking_level ?? null;
    }
    if (publisher) {
      agent.publisher = true;
      agent.source = event.source;
    }
  }

  function addEdge(from, to, event) {
    if (!from || !to || from === to) return;
    const id = JSON.stringify([from, to]);
    const edge = edges.get(id) ?? { id, from, to, count: 0, assignments: 0, kind: 'communication' };
    if (event) {
      edge.count++;
      if (event.type === 'task_assigned') edge.assignments++;
      edge.lastSeen = event.recorded_at;
    } else {
      edge.kind = 'session';
    }
    edges.set(id, edge);
  }

  // The API orders events newest first. Apply state transitions from oldest to newest.
  for (const event of [...events].reverse()) {
    addAgent(event.from, event);
    addAgent(event.to, event);
    addEdge(event.from, event.to, event);
    if (!event.task_id) continue;

    const task = tasks.get(event.task_id) ?? newTask(event.task_id);
    task.lastSeen = event.recorded_at;
    task.parentId = event.parent_task_id || task.parentId;
    task.sources.add(event.source);
    if (event.type === 'task_assigned') {
      if (event.to) {
        if (task.owner !== event.to) task.report = null;
        task.owner = event.to;
        task.assignment = event;
        task.acknowledged = event.to === event.from;
      }
      task.summary = event.text || task.summary;
    } else {
      if (event.type === 'task_status_changed') {
        task.owner ||= event.from;
        task.report = event;
      }
      if (task.assignment && event.from === task.owner) task.acknowledged = true;
    }
    if (!task.summary && event.text) task.summary = event.text;
    if (event.status && event.type !== 'check_result' && event.type !== 'check_retired') {
      const explicit = ['task_assigned', 'task_status_changed'].includes(event.type);
      if (explicit || !task.explicitStatus) {
        task.status = event.status;
        task.statusEvent = event;
      }
      if (explicit) task.explicitStatus = true;
    }
    tasks.set(task.id, task);
  }

  for (const handoff of handoffs) {
    if (tasks.has(handoff.taskId)) continue;
    tasks.set(handoff.taskId, { ...newTask(handoff.taskId), lastSeen: handoff.pickup?.at ?? handoff.requestedAt });
  }

  const taskList = [...tasks.values()].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
  for (const agent of agents.values()) {
    if (agent.parentId && agents.has(agent.parentId)) addEdge(agent.parentId, agent.id);
    if (agent.source === 'opencode') {
      agent.statusSource = 'OpenCode session';
      continue;
    }
    const assigned = taskList.filter((task) => task.owner === agent.id);
    const current = assigned.find((task) => task.status === 'in_progress') ??
      assigned.find((task) => task.status === 'blocked') ?? assigned[0];
    agent.taskId = current?.id ?? null;
    if (current?.status === 'in_progress') agent.status = 'working';
    if (current?.status === 'blocked') agent.status = 'blocked';
    agent.statusSource = 'Latest reported task status';
  }

  const agentList = [...agents.values()].sort((a, b) => {
    if (a.id === 'coordinator') return -1;
    if (b.id === 'coordinator') return 1;
    return (b.lastSeen ?? '').localeCompare(a.lastSeen ?? '') || a.name.localeCompare(b.name);
  });
  return { agents: agentList, tasks: taskList, edges: [...edges.values()], ...buildReportedThreads(events) };
}
