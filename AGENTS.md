# Agent Dashboard repository guide

Agent Dashboard follows tasks, messages, and agent relationships from JSONL activity logs and an optional OpenCode V2 connection. It runs as a local workspace, a hosted summary, and a remote live workspace.

## Build and run

- Use Node.js 22.12 or newer and install dependencies with `npm ci`.
- Start the local dashboard with `npm run dev` at `http://127.0.0.1:4317`. To verify the built app, run `npm run build` followed by `npm start`. Dev and preview both mount the dashboard API and use the same port.
- Build the hosted summary with `npm run build:hosted` and the remote live UI with `npm run build:live`. Use the checks for the affected features. [Validation guide](docs/validation.md)

## Where to work

| Area | Entry points |
| --- | --- |
| Views, navigation, polling, and project controls | [src/main.jsx](src/main.jsx) |
| Derived tasks, agents, relationships, checks, and alerts | [src/data.js](src/data.js), [src/attention.js](src/attention.js) |
| Project settings, log ingestion, and local API | [server/projects.js](server/projects.js), [server/logs.js](server/logs.js), [server/dashboard.js](server/dashboard.js) |
| OpenCode sessions, draft links, and handoff history | [server/opencode.js](server/opencode.js), [src/handoff.js](src/handoff.js), [src/opencode-draft.js](src/opencode-draft.js), [server/handoffs.js](server/handoffs.js) |
| Graph, message rendering, and theming | [src/graph.jsx](src/graph.jsx), [src/markdown.jsx](src/markdown.jsx), [src/styles.css](src/styles.css), [src/themes.css](src/themes.css) |
| Hosted snapshot and remote live relay | [hosted/](hosted/), [scripts/sync-hosted.js](scripts/sync-hosted.js), [scripts/connect-live.js](scripts/connect-live.js) |

## Conventions to preserve

- Match the surrounding JavaScript ES modules with explicit relative import extensions, two-space indentation, and single quotes. Use React function components and hooks, Lucide icons, and the existing CSS theme variables. Use the shared Markdown renderers for activity text and previews.
- Keep shared data helpers usable in both the React app and the Node collector. The dashboard API returns newest-first events. The task model replays them oldest first, and latest-check selection depends on the original newest-first order.
- Preserve the JSONL field names, stable identifiers, and compatibility with logs that omit optional fields. Keep task status, check results, and OpenCode session status independent. Preserve verbatim and summary labels when presenting or quoting messages. [Activity log contract](docs/activity-log.md)
- Keep settings changes and desktop handoff actions on the local API. The hosted summary uses the versioned field allowlist in `hosted/snapshot.js`. The read-only live relay uses its own project allowlist and can carry full conversation content.
- Use synthetic activity and temporary settings for checks that write state. Keep `.dashboard/` and build output out of commits.

For the runtime flows and storage boundaries, see [Architecture](docs/architecture.md). For user setup and hosting, see the [README](README.md).
