# @local/task-tracker — DeepSeek Harness bundle

This folder is a local DeepSeek Harness bundle that:

1. connects the tracker's MCP endpoint (`http://127.0.0.1:4317/mcp`) as server `tasktracker` (tools `mcp__tasktracker__*`, on-demand loading);
2. adds a native **Task tracker** page to the left sidebar (slot `main` + `sidebar.panellist`), built from the same React UI as the standalone web app, with a workspace chooser (recent workspaces, add by folder or from the DeepSeek Harness workspace list) and the previous workspace opened by default;
3. offers an "open in browser tab" button that opens `http://127.0.0.1:4317` in DSH's right-sidebar Browser (Electron webview on Desktop);
4. adds an "Отдать агенту" button in the card window that creates a new conversation in the matching DSH workspace with a handoff prompt for `claim_task` in the composer (prompt template, preview and optional agent-preset id are configurable in the dialog).
5. adds an "Отдать все из Todo (N)" button in the board filters that opens one new conversation with a batch prompt listing every AI-visible Todo task in claim order (editable template with `{{workspace}}`, `{{workspaceName}}`, `{{count}}`, `{{tasks}}`, preview and optional preset; disabled when Todo has no AI-visible tasks or another task is already in progress). The agent takes tasks one by one via `claim_task`, submits each for review, and calls `block_task` for tasks needing a human decision before moving on; returned tasks with feedback should get new criteria via `add_criterion`.

## Install

Option A — Plugins manager (Desktop / Web GUI):

1. Open **Plugins** → **Add plugin** (or the plugin install dialog).
2. Choose the local directory `dsh/task-tracker` of this repository.
3. Enable the bundle if it is not enabled automatically.
4. Start the tracker server (`npm start` in the repository root) and open the **Task tracker** entry in the left sidebar. The first page lets you pick or add a workspace (DeepSeek Harness workspaces "From DeepSeek Harness" are listed as one-click suggestions); afterwards the previous workspace opens by default. The agent uses the active workspace (the last one opened) unless it passes `workspace` explicitly — see `list_workspaces`.

Option B — profile patch (advanced): add the bundle directory to `dsh.profile.bundles` or install it with the harness CLI; the bundle patch inserts the MCP row and the client row.

## Server lifecycle (autostart/autostop)

The Host half (`index.js`) starts the tracker server for you: when DeepSeek Harness boots it checks `GET /api/health` at the tracker URL (read from `tracker.config.json` `HOST`/`PORT`, or `config.url`) and, if the server is not running, spawns `npm start` in the repository root (`dsh/task-tracker/../..`). It polls health until the server is ready (the `npm start` prestart build is included; timeout `startTimeoutMs`, default 60000 ms) and logs the child output to `os.tmpdir()/task-tracker-autostart-<hash>.log`. A PID state file (`os.tmpdir()/task-tracker-autostart-<hash>.json`) lets the next DSH start adopt a server left over from a force-killed previous run. When the plugin is disposed or the harness exits, the process group it started (`npm start` + `node server/dist/index.js`) is terminated (SIGTERM, then SIGKILL fallback). A server that was already running before DSH started (for example started manually in a terminal) is **not** claimed, restarted or stopped.

Row options (`config` of the `task-tracker` row in `cordis.patch.yml`, all optional):

| Key                     | Default                                           | Meaning                              |
| ----------------------- | ------------------------------------------------- | ------------------------------------ |
| `autoStart`             | `true`                                            | `false` disables the whole lifecycle |
| `projectDir`            | repository root inferred from `index.js`          | directory where `npm start` runs     |
| `url`                   | `http://HOST:PORT` from `tracker.config.json`     | tracker URL used for health checks   |
| `command` / `args`      | resolved `npm` / `['start']`                      | command to spawn                     |
| `startTimeoutMs`        | `60000`                                           | how long to wait for `/api/health`   |
| `stateFile` / `logFile` | `os.tmpdir()/task-tracker-autostart-*.json\|.log` | override locations                   |

On POSIX the child is spawned in its own process group so the whole `npm start` tree is stopped; common system PATH directories (`/usr/sbin`, `/usr/local/bin`, `/usr/bin`, `/bin`) are appended for the child so a minimal desktop PATH still finds `npm`/`node`.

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
