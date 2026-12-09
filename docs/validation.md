# Development validation

Use Node.js 22.12 or newer and `npm ci` for a fresh checkout. The package exposes build scripts for each UI. Use the builds and runtime checks that exercise the changed code. [Package scripts](../package.json)

| Command | Verifies |
| --- | --- |
| `npm run build` | Local React bundle in `dist/` |
| `npm run build:hosted` | Separate summary bundle in `dist-hosted/` |
| `npm run build:live` | Full UI bundle with the `/live/` asset base in `dist-live/` |
| `npm run dev` or `npm start` after building | Local UI and Vite dashboard middleware at `http://127.0.0.1:4317` |

## Local log and UI checks

1. In a scratch copy with its own `.dashboard/`, start the local app. Save the two example JSONL files in a temporary folder and add it through the project switcher. Confirm that one task shows its assignment, acknowledgement, and status. The main feed should read newest first and the task conversation oldest first. [Example JSONL files](activity-log.md#example-project)
2. Add a new JSONL file while the dashboard is running. Include a valid event, a duplicate with the same event ID and project, and a malformed line. Confirm discovery on refresh, one copy of the duplicated event, and a warning for the malformed line.
3. Add a second fixture project with a distinct event or task and switch between projects. Confirm that events stay scoped to the selected folder and the selection survives a browser reload. For settings changes, also load a legacy single-project settings file in the scratch copy.
4. Check **Needs attention** with a queued assignment older than 30 minutes, then append a reply from its assignee. Appending a failed named check on an open task should raise an alert. A pass or retirement with the same check identity should clear it. Confirm task status independently.
5. For freshness changes, try an absent, current, and stale mirror heartbeat. For UI changes, check the affected views at desktop and narrow widths, then repeat the interaction in a second theme. [Heartbeat format](activity-log.md#cloud-mirror-heartbeat)

## Integration checks

Use temporary settings, log, and storage paths. A Node HTTP fixture can mount `createDashboardApi(settingsPath)`. The OpenCode adapter can read a fixture server on loopback. `collectSnapshot(names, settingsFile)`, `createHostedServer({ dataDir, ... })`, and `createLiveRelay({ settingsPath, ... })` support checks with synthetic projects and temporary state.

| Area | Scenario |
| --- | --- |
| OpenCode ingestion | Supply sessions, messages, and approvals from a loopback fixture. Verify task matching, parent sessions, and approval counts. Simulate an unavailable connection and confirm that local log events still load. |
| Handoff | Check prompt labels, marker parsing, and the blank-draft fallback for a long encoded link. In a temporary handoff store, verify that a matching session records pickup and reports are scoped to the pickup window. For desktop integration, use a registered service and a test worktree to verify draft review and first-message pickup. |
| Hosted summary | Collect a snapshot from a named fixture project. Verify the allowed fields through `/api/overview`, including status, checks, counts, and freshness. With loopback credentials, upload newer and older captures and confirm that the latest stays available. Check the stale indicator with an old capture timestamp. |
| Remote live | Start a relay against two fixture projects and share one by name. Check that the permitted project returns its events and ID/name settings, and that unshared project requests and settings mutations are rejected. When checking the hosted live UI, verify per-tab project selection, unavailable-PC feedback, and the hosted summary link. |

For deployment and Windows task setup, use the [README](../README.md#hosted-read-only-dashboard).
