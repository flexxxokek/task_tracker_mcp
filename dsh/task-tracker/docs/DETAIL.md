# Task tracker

This bundle connects DeepSeek Harness to the local **Task Tracker** (the `task_tracker_mcp` project): a kanban board for the human and an MCP interface for the agent, both over markdown files in the game project's `tasks/` folder.

## What the bundle adds

- **A native board page** in the left sidebar ("Task tracker" / "Трекер задач"). It renders the same React board as the standalone web UI (columns, drag and drop, card window, journal, attachments, tools registry, scheduler panel) directly in the harness main panel and inherits the host theme tokens.
- **An MCP connection** `tasktracker` to `http://127.0.0.1:4317/mcp` with on-demand tool loading. The agent gets tools named `mcp__tasktracker__claim_next_task`, `mcp__tasktracker__list_tasks`, `mcp__tasktracker__get_task`, `mcp__tasktracker__create_task`, `mcp__tasktracker__add_note`, `mcp__tasktracker__check_criterion`, `mcp__tasktracker__attach`, `mcp__tasktracker__submit_for_review`, `mcp__tasktracker__block_task`, `mcp__tasktracker__get_tools_overview` and `mcp__tasktracker__validate_tools_snapshot`.
- **An "open in browser tab" action** on the board page that opens the standalone tracker UI in DSH's built-in right-sidebar Browser (Electron webview on Desktop).

## Requirements

1. The tracker server must be running: `npm start` in the `task_tracker_mcp` folder (default `http://127.0.0.1:4317`).
2. `tracker.config.json` (or environment variables) must point `PROJECT_DIR` at the game project whose tasks the tracker manages. For the bundled example project it already points at `./example`.

If the server is not running, the page shows a connection screen where the URL can be changed; the MCP client reconnects automatically in the background (`failOnStartupError: false`, reconnect enabled).

## Changing the tracker URL

- **Board page**: if the server cannot be reached, enter the actual address (for example `http://127.0.0.1:4317`) on the connection screen. The address is stored in the browser's local storage for the harness origin.
- **MCP connection**: edit the `url` of the `task-tracker-mcp` row in the bundle's `cordis.patch.yml` or override it in the profile's `cordis.patch.yml`.
- **Bearer token**: if the tracker runs with `AGENT_TOKEN`, add `headers: { Authorization: "Bearer <token>" }` to the MCP row.

## Limitations

- The board page fetches `http://127.0.0.1:4317` directly from the harness page; the tracker allows CORS for loopback origins (`http://127.0.0.1:*`, `http://localhost:*`, `[::1]`), for the Desktop window origin `dsh-app://app` (Electron custom scheme) and for origins listed in `ALLOWED_ORIGINS`.
- The tracker server must be reachable from this machine; there is no remote access by design.
- The MCP tools are hidden until the agent loads them with `mcp__tasktracker__load_tools` (on-demand tool loading). The agent instructions in `AGENTS.md` describe the workflow.
- The daily "update tools snapshot" task is created by the tracker's scheduler, not by the harness; the harness does not start the agent automatically.
