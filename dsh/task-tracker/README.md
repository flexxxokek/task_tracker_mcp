# @local/task-tracker — DeepSeek Harness bundle

This folder is a local DeepSeek Harness bundle that:

1. connects the tracker's MCP endpoint (`http://127.0.0.1:4317/mcp`) as server `tasktracker` (tools `mcp__tasktracker__*`, on-demand loading);
2. adds a native **Task tracker** page to the left sidebar (slot `main` + `sidebar.panellist`), built from the same React UI as the standalone web app, with a workspace chooser (recent workspaces, add by folder or from the DeepSeek Harness workspace list) and the previous workspace opened by default;
3. offers an "open in browser tab" button that opens `http://127.0.0.1:4317` in DSH's right-sidebar Browser (Electron webview on Desktop);
4. adds an "Отдать агенту" button in the card window that creates a new conversation in the matching DSH workspace with a handoff prompt for `claim_task` in the composer (prompt template, preview and optional agent-preset id are configurable in the dialog).

## Install

Option A — Plugins manager (Desktop / Web GUI):

1. Open **Plugins** → **Add plugin** (or the plugin install dialog).
2. Choose the local directory `dsh/task-tracker` of this repository.
3. Enable the bundle if it is not enabled automatically.
4. Start the tracker server (`npm start` in the repository root) and open the **Task tracker** entry in the left sidebar. The first page lets you pick or add a workspace (DeepSeek Harness workspaces "From DeepSeek Harness" are listed as one-click suggestions); afterwards the previous workspace opens by default. The agent uses the active workspace (the last one opened) unless it passes `workspace` explicitly — see `list_workspaces`.

Option B — profile patch (advanced): add the bundle directory to `dsh.profile.bundles` or install it with the harness CLI; the bundle patch inserts the MCP row and the client row.

## Requirements

- DeepSeek Harness `0.3.x` (`engines.dsh: ^0.3.0-rc.2`).
- The tracker server running locally (see the repository README).

## Development

`client.js` is generated from `src/client-entry.tsx` (which imports the shared UI from `web/src/tracker`) by the repository build:

```bash
npm run build:dsh
```

React is taken from the harness module table (`require('react')`); everything else is bundled into `client.js`.

## Configuration

- Tracker URL for the board: change it on the connection screen (stored in `localStorage` under `tt-dsh-base-url`). Default: `http://127.0.0.1:4317`.
- Tracker URL for MCP: `cordis.patch.yml` → row `task-tracker-mcp` → `config.url`.
- Bearer token (`AGENT_TOKEN`): add `headers.Authorization: Bearer <token>` to the MCP row config.

When the MCP row cannot connect at harness startup it does not block activation (`failOnStartupError: false`) and reconnects in the background.
