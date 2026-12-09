export const maxSnapshotBytes = 1024 * 1024;
export const staleAfterMs = 3 * 60 * 1000;

export function isSharedLabel(value) {
  return typeof value === 'string' && value.length <= 96 &&
    /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._()+-]*$/u.test(value);
}

function requireValue(condition) {
  if (!condition) throw new Error('Invalid hosted snapshot.');
}

function label(value) {
  requireValue(isSharedLabel(value));
  return value;
}

function timestamp(value, optional = false) {
  if (optional && value === null) return value;
  requireValue(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value);
  return value;
}

function status(value, options) {
  requireValue(options.includes(value));
  return value;
}

function count(value, minimum = 0) {
  requireValue(Number.isSafeInteger(value) && value >= minimum);
  return value;
}

// Both the collector and the host rebuild the payload from these fields.
export function readSnapshot(input) {
  requireValue(input?.version === 1 && Array.isArray(input.projects) && input.projects.length > 0);
  const projects = input.projects.map((project) => {
    requireValue(Array.isArray(project?.tasks) && Array.isArray(project.checks) && project.sources);
    const { logs, openCode, mirror } = project.sources;
    requireValue(logs && openCode && mirror);
    return {
      id: label(project.id),
      name: label(project.name),
      tasks: project.tasks.map((task) => ({
        id: label(task?.id),
        status: status(task.status, ['queued', 'in_progress', 'blocked', 'completed', 'failed', 'cancelled', 'unknown']),
        updatedAt: timestamp(task.updatedAt),
      })),
      checks: project.checks.map((check) => ({
        id: label(check?.id),
        taskId: check.taskId === null ? null : label(check.taskId),
        status: status(check.status, ['completed', 'failed', 'retired']),
        checkedAt: timestamp(check.checkedAt),
      })),
      approvals: project.approvals === null ? null : count(project.approvals),
      sources: {
        logs: { status: status(logs.status, ['readable', 'partial', 'unavailable']), checkedAt: timestamp(logs.checkedAt) },
        openCode: { status: status(openCode.status, ['off', 'connected', 'partial', 'unavailable']), checkedAt: timestamp(openCode.checkedAt, true) },
        mirror: {
          status: status(mirror.status, ['ok', 'error', 'unreported', 'invalid']),
          lastSuccessAt: timestamp(mirror.lastSuccessAt, true),
          intervalSeconds: count(mirror.intervalSeconds, 1),
        },
      },
    };
  });
  requireValue(new Set(projects.map(({ id }) => id)).size === projects.length);
  return { version: 1, capturedAt: timestamp(input.capturedAt), projects };
}
