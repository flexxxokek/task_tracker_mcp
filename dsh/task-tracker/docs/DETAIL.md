# Task tracker

This bundle connects DeepSeek Harness to the local **Task Tracker** (the `task_tracker_mcp` project): a kanban board for the human and an MCP interface for the agent, both over markdown files in the game project's `tasks/` folder.

## What the bundle adds

- **A native page** in the left sidebar ("Task tracker" / "Трекер задач"). It starts with the **workspace chooser** (recent workspaces, all workspaces, adding a workspace by project folder or from the DeepSeek Harness workspace list) and opens the previous workspace by default when there is one. A workspace can be switched from the board header. The board is the same React UI as the standalone web app (columns, drag and drop, card window, journal, attachments), rendered directly in the harness main panel and inheriting the host theme tokens; each workspace has its own `tasks/` directory and SSE stream. Tool/skill hints are part of the task description; the tracker never generates tasks automatically.
- **An MCP connection** `tasktracker` to `http://127.0.0.1:4317/mcp` with on-demand tool loading. The agent gets tools named `mcp__tasktracker__list_workspaces`, `mcp__tasktracker__claim_next_task`, `mcp__tasktracker__claim_task`, `mcp__tasktracker__list_tasks`, `mcp__tasktracker__get_task`, `mcp__tasktracker__create_task`, `mcp__tasktracker__add_note`, `mcp__tasktracker__check_criterion`, `mcp__tasktracker__attach`, `mcp__tasktracker__submit_for_review` and `mcp__tasktracker__block_task`. Every workspace-aware tool accepts an optional `workspace` parameter (id or name from `list_workspaces`); without it the tool acts on the active workspace — the one the human opened last in the tracker UI.
- Successful `claim_next_task` / `claim_task` results carry a `reminder` field that tells the agent to call `block_task` (instead of guessing, making silent assumptions, asking only in chat or leaving the task `in_progress`) whenever human input, a decision, missing data, a tool/skill or access is required; tasks tagged `needs-decision` get an extra lead-in. The default handoff prompt and the `AGENTS.md` template state the same rule.
- **Server autostart/autostop**: when the harness starts, the Host half checks the tracker health endpoint and runs `npm start` in the tracker repository only if no server is already running; it waits for readiness (the build is part of `npm start`) and logs the child output to a temporary file. When the plugin is disposed or the harness exits, the process tree it started is stopped. A tracker server that was already running before (for example from a terminal) is left untouched and is not stopped on exit. Disable with `config.autoStart: false` on the `task-tracker` row; `config.url`, `config.command`, `config.args`, `config.startTimeoutMs`, `config.projectDir`, `config.stateFile` and `config.logFile` are optional overrides.
- **An "open in browser tab" action** on the board page that opens the standalone tracker UI in DSH's built-in right-sidebar Browser (Electron webview on Desktop).
- **An "Отдать агенту" (hand to agent) button** in the card window: it opens a new DeepSeek Harness session in the DSH workspace whose folder matches the tracker workspace `projectDir` (the DSH workspace is created from that folder when missing), switches to the conversation and puts a handoff prompt into the composer. The prompt tells the agent to take exactly this task via `claim_task(id=…, workspace=…)`; it is a draft, so the user can edit it and presses Send. Before opening the session a dialog shows the prompt template (supports `{{workspace}}`, `{{workspaceName}}`, `{{taskId}}`, `{{title}}`, persisted in local storage), a live preview and an optional agent-preset id (empty = the default preset; built-in preset ids are suggested). The button is available only for tasks in `todo` with `ai_allowed = true` and only when no other AI-visible task of the workspace is `in_progress`; other cards show a disabled button with the reason.

## Requirements

1. The tracker server must be running: `npm start` in the `task_tracker_mcp` folder (default `http://127.0.0.1:4317`).
2. Workspaces are configured in `tracker.config.json` (`WORKSPACES`) or added directly from the tracker page: enter a project folder path, or click one of the suggested DeepSeek Harness workspaces. Without `WORKSPACES` the single legacy workspace from `PROJECT_DIR` is used (the bundled example points at `./example`).
3. The previous workspace opens by default; the preference "Открывать последний workspace сразу при запуске" on the chooser page switches that off.

If the server is not running, the page shows a connection screen where the URL can be changed; the MCP client reconnects automatically in the background (`failOnStartupError: false`, reconnect enabled).

## Changing the tracker URL

- **Board page**: if the server cannot be reached, enter the actual address (for example `http://127.0.0.1:4317`) on the connection screen. The address is stored in the browser's local storage for the harness origin.
- **MCP connection**: edit the `url` of the `task-tracker-mcp` row in the bundle's `cordis.patch.yml` or override it in the profile's `cordis.patch.yml`.
- **Bearer token**: if the tracker runs with `AGENT_TOKEN`, add `headers: { Authorization: "Bearer <token>" }` to the MCP row.

## Limitations

- The board page fetches `http://127.0.0.1:4317` directly from the harness page; the tracker allows CORS for loopback origins (`http://127.0.0.1:*`, `http://localhost:*`, `[::1]`), for the Desktop window origin `dsh-app://app` (Electron custom scheme) and for origins listed in `ALLOWED_ORIGINS`.
- The tracker server must be reachable from this machine; there is no remote access by design.
- The MCP tools are hidden until the agent loads them with `mcp__tasktracker__load_tools` (on-demand tool loading). The agent instructions in `AGENTS.md` describe the workflow.
- The harness never starts agents automatically for tracker tasks: a task is pulled by the agent (on the human's «начинай» command, or via the «Отдать агенту» handoff button which opens a session with the prompt as an unsent draft) or created manually; there is no scheduler and no auto-generated task. All tool/skill hints live directly in the task description.
- Workspaces added from the page are stored in the tracker's state file (`.task-tracker-state.json` next to `tracker.config.json`); removing one from the UI only removes it from the list and keeps its files on disk. Workspaces from `tracker.config.json` cannot be removed from the UI.
- The handoff button relies on the harness Client workspace APIs of DSH 0.3.x (`uiWorkspace.startSession`, `workspaces.list/create`); it is only rendered inside the harness page (the standalone web UI shows no handoff button and the generic "copy agent command" button instead). An unknown agent-preset id is reported by the harness's own session-creation notice.
