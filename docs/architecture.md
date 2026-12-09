# Agent Dashboard architecture

```mermaid
flowchart LR
    Sources["Project JSONL, mirror heartbeat, and optional OpenCode"]
    Sources --> Vite["Vite with dashboard API"]
    Vite --> Local["Local workspace"]
    Sources --> Collector["Snapshot collector"]
    Collector -->|HTTPS upload| Store["Hosted snapshot API and store"]
    Store --> Summary["Hosted summary"]
    Sources --> Relay["PC relay with dashboard API"]
    Relay -->|SSH reverse tunnel| Proxy["Hosted live endpoint"]
    Proxy --> Live["Remote live workspace"]
```

## Local workspace

The React app starts in `src/main.jsx`. It uses hash navigation for Overview, Agents, Tasks, Activity log, and Relationships. It polls `GET /api/dashboard` every three seconds, keeps the last successful payload on refresh errors, and resets open details when the active project changes. Vite mounts the same Node middleware in dev and preview on loopback port 4317. [React entry point](../src/main.jsx) · [Vite configuration](../vite.config.js)

The project store reads `.dashboard/settings.json`, including older single-project settings. Each saved project has a stable ID, a display name, an absolute activity folder, and optional OpenCode settings. The local switcher saves the active project ID. Project and handoff writes are serialized and replace their JSON files through temporary files. [Project store](../server/projects.js) · [Handoff store](../server/handoffs.js)

| Local API route | Purpose |
| --- | --- |
| `GET /api/dashboard` | Read the selected project, merged events, OpenCode sessions, source freshness, and handoff history |
| `POST /api/dashboard/projects` | Add and select a project |
| `PUT /api/dashboard/settings` | Edit a project's sources |
| `PUT /api/dashboard/active-project` | Save the selected project |
| `POST /api/dashboard/handoff/open` | Request an OpenCode Desktop draft for the confirmed worktree |

The API requires a loopback Host header and checks the Origin when present. The log reader scans the configured folder for JSONL files, caches parsed files by size and timestamps, and normalizes event times to UTC. It reports malformed lines and deduplicates events by explicit ID or record hash within the event's project. When duplicates exist, the reporting agent's own file takes precedence. `mirror-status.json` is an optional source of cloud sync freshness. [Dashboard middleware](../server/dashboard.js) · [Log reader](../server/logs.js) · [Activity log contract](activity-log.md)

## Shared data and views

- `src/data.js` builds tasks, agents, and relationships from events and native OpenCode session records. The API and collector supply events newest first. The task model applies transitions oldest first. Conversations also read oldest first.
- `latestCheckResults` uses the latest event for each task and check ID. Taskless checks use the reporter and check ID. `src/attention.js` derives blocked and failed tasks, pending approvals, unacknowledged assignments, and failed-check alerts. A check rerun or retirement can clear a failed-check alert independently of task status.
- Agent relationships use the sender, recipient, and OpenCode parent session. The Threads view uses the reporting thread's `session_id` and `parent_session_id` from log events. `src/graph.jsx` renders these relationships with React Flow.
- `src/overview.jsx` renders attention and freshness. `src/markdown.jsx` renders activity text with HTTP(S) links and uses image alt text in place of remote images. `src/theme.jsx` selects the CSS theme. Theme and activity-window preferences are stored in the browser.

## OpenCode sessions and handoffs

`server/opencode.js` reads a loopback OpenCode V2 API. It reads up to 20 recent unarchived sessions in the configured directory, their latest 30 messages, and pending approvals. The dashboard shares in-flight requests and caches the result for nine seconds. An explicit `metadata.task_id` takes precedence over an opening handoff marker, followed by a known task ID matched as a whole token in the session title. [OpenCode adapter](../server/opencode.js) · [Dashboard middleware](../server/dashboard.js)

`src/handoff.js` builds a prompt from recorded assignment, status, conversation, and check evidence. The handoff review shows the configured worktree for confirmation. The shared link builder creates an `opencode://new-session` URL. Long prompts use a blank draft with a clipboard or manual-paste fallback. The server verifies the configured worktree and registered local OpenCode service before launching the draft. The user sends the first message in OpenCode. [Prompt builder](../src/handoff.js) · [Draft link and marker](../src/opencode-draft.js) · [Desktop launcher](../server/opencode-draft.js)

The local `.dashboard/handoffs.json` stores requests, launch state, and observed pickups. Pickup matches the opening message's handoff ID and task against the saved project, worktree, and request time. Task reports and checks are shown from pickup until the next pickup on that task. Task outcomes come from recorded task status updates. [Handoff store](../server/handoffs.js) · [Handoff report windows](../src/data.js)

## Hosted summary

`scripts/sync-hosted.js` reads saved projects and their sources directly on the PC. It selects projects by exact saved name, reuses the data model, and sends a version 1 snapshot to bearer-authenticated `POST /api/sync`. Both the collector and host rebuild the snapshot from the fields defined in `hosted/snapshot.js`. These include project names and IDs, task IDs and statuses, latest named checks, approval counts, and freshness metadata. Task and check labels must fit the hosted schema to appear in the summary. [Collector](../scripts/sync-hosted.js) · [Snapshot schema](../hosted/snapshot.js)

`hosted/server.js` persists the latest accepted snapshot in `snapshot.json` under its data directory and ignores uploads whose capture time is at or before the stored one. The separate summary frontend polls Basic-authenticated `GET /api/overview` every 15 seconds. It marks the snapshot stale at three minutes using the earlier of capture and receipt time. [Hosted server](../hosted/server.js) · [Summary UI](../hosted/main.jsx)

## Remote live workspace

`npm run build:live` builds the local React app with a `/live/` base URL. The hosted server verifies the viewer's Basic credentials and forwards `GET /live/api/dashboard` with a separate relay token through an SSH reverse forward on the host's loopback port 4319. The PC relay mounts `createDashboardApi` in shared-project mode. It filters to its configured project names, returns the project ID and name in settings, and displays observed handoff pickups without persisting them. The relay returns detailed activity and conversations. The hosted server streams the response with `no-store`. [Hosted proxy](../hosted/server.js) · [PC relay](../scripts/connect-live.js) · [Shared dashboard API](../server/dashboard.js)

The live browser switches projects using its own `?project=` parameter. It hides source settings and handoff launch controls, pauses polling in background tabs, and offers a link back to hosted summaries when the PC is unavailable. [React entry point](../src/main.jsx)

The PowerShell installer registers the collector or tunnel as a Windows scheduled task for the signed-in user. The hosted Docker image packages both frontends and runs the Node server on loopback port 4318. The direct `npm run start:hosted` entry point defaults to port 8080 unless `PORT` is set. [Windows installer](../scripts/install-hosted-sync.ps1) · [Dockerfile](../Dockerfile.hosted) · [Hosted setup](../README.md#hosted-read-only-dashboard)
