import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createTrackerApp } from '../src/app.js';
import { silentLogger } from '../src/logger.js';
import { createTestTracker, listen, type RunningServer, type TestTracker } from './helpers.js';

interface ToolCallResult {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

function textOf(result: unknown): string {
  return (result as ToolCallResult).content.map((c) => c.text ?? '').join('\n');
}

function jsonOf<T = Record<string, any>>(result: unknown): T {
  return JSON.parse(textOf(result)) as T;
}

async function connectMcp(url: string): Promise<Client> {
  const client = new Client({ name: 'tracker-ws-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`));
  await client.connect(transport);
  return client;
}

describe('workspaces', () => {
  let ctx: TestTracker | undefined;
  let server: RunningServer | undefined;

  afterEach(async () => {
    if (server) await server.close();
    server = undefined;
    if (ctx) await ctx.cleanup();
    ctx = undefined;
  });

  async function setup(
    workspaces = [
      { id: 'alpha', name: 'Alpha' },
      { id: 'beta', name: 'Beta' },
    ],
  ) {
    ctx = await createTestTracker({}, { workspaces });
    server = await listen(ctx.tracker);
    const base = server.url;
    const api = async (
      method: string,
      p: string,
      body?: unknown,
      headers?: Record<string, string>,
    ) => {
      const response = await fetch(`${base}${p}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await response.text();
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = text;
      }
      return { status: response.status, json };
    };
    return { base, api };
  }

  it('lists workspaces, keeps task stores isolated and defaults to the first workspace', async () => {
    const { api } = await setup();
    const list = await api('GET', '/api/workspaces');
    expect(list.status).toBe(200);
    expect(list.json.workspaces.map((w: any) => w.id)).toEqual(['alpha', 'beta']);
    expect(list.json.workspaces.map((w: any) => w.name)).toEqual(['Alpha', 'Beta']);
    expect(list.json.workspaces[0]).toMatchObject({
      active: true,
      source: 'config',
      last_used_at: null,
      counts: { total: 0, invalid: 0 },
    });
    expect(list.json.active).toBe('alpha');
    expect(list.json.default).toBe('alpha');
    expect(list.json.lastWorkspace).toBeNull();
    expect(list.json.recent).toEqual([]);

    const createdA = await api('POST', '/api/workspaces/alpha/tasks', { title: 'Задача A' });
    expect(createdA.status).toBe(201);
    await api('POST', '/api/workspaces/beta/tasks', { title: 'Задача B' });
    const { tasks: aTasks } = (await api('GET', '/api/workspaces/alpha/tasks')).json;
    const { tasks: bTasks } = (await api('GET', '/api/workspaces/beta/tasks')).json;
    expect(aTasks.map((t: any) => t.title)).toEqual(['Задача A']);
    expect(bTasks.map((t: any) => t.title)).toEqual(['Задача B']);
    // task files live in separate tasks/ directories
    expect(
      await fs.readdir(path.join(ctx!.dir, 'projects', 'alpha', 'tasks', 'items')),
    ).toHaveLength(1);
    expect(
      await fs.readdir(path.join(ctx!.dir, 'projects', 'beta', 'tasks', 'items')),
    ).toHaveLength(1);
    // counts are per workspace
    const list2 = await api('GET', '/api/workspaces');
    expect(list2.json.workspaces[0].counts).toMatchObject({ todo: 1, total: 1 });
    expect(list2.json.workspaces[1].counts).toMatchObject({ todo: 1, total: 1 });
    // legacy unscoped route follows the active workspace (alpha)
    const legacy = await api('GET', '/api/tasks');
    expect(legacy.json.tasks.map((t: any) => t.title)).toEqual(['Задача A']);
    // unknown workspace
    const unknown = await api('GET', '/api/workspaces/nope/tasks');
    expect(unknown.status).toBe(404);
    expect(unknown.json.error.code).toBe('NOT_FOUND');
  });

  it('remembers the active workspace and history, persists them and restores on restart', async () => {
    const { api, base } = await setup();
    const openedBeta = await api('POST', '/api/workspaces/beta/open');
    expect(openedBeta.status).toBe(200);
    expect(openedBeta.json.active).toBe('beta');
    expect(openedBeta.json.lastWorkspace).toBe('beta');
    expect(openedBeta.json.recent).toEqual(['beta']);
    expect(openedBeta.json.workspaces.find((w: any) => w.id === 'beta')).toMatchObject({
      active: true,
      last_used_at: expect.any(String),
    });

    await api('POST', '/api/workspaces/alpha/open');
    const list = (await api('GET', '/api/workspaces')).json;
    expect(list.active).toBe('alpha');
    expect(list.recent).toEqual(['alpha', 'beta']);
    expect(list.lastWorkspace).toBe('alpha');

    // legacy route now writes to alpha
    await api('POST', '/api/tasks', { title: 'В активном alpha' });
    expect((await api('GET', '/api/workspaces/alpha/tasks')).json.tasks).toHaveLength(1);
    expect((await api('GET', '/api/workspaces/beta/tasks')).json.tasks).toHaveLength(0);

    const stateFile = ctx!.config.stateFile;
    const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    expect(state.active).toBe('alpha');
    expect(state.lastWorkspace).toBe('alpha');
    expect(state.history.map((h: any) => h.id)).toEqual(['alpha', 'beta']);

    // PUT /api/active-workspace also switches
    const put = await api('PUT', '/api/active-workspace', { workspace: 'beta' });
    expect(put.json.active).toBe('beta');

    // "restart": same config/state, new app instance
    const config = ctx!.config;
    await server!.close();
    server = undefined;
    await ctx!.tracker.stop();
    const restarted = createTrackerApp({ config, logger: silentLogger });
    await restarted.start();
    const server2 = await listen(restarted);
    try {
      const res = await fetch(`${server2.url}/api/workspaces`);
      const data = (await res.json()) as any;
      expect(data.active).toBe('beta');
      expect(data.lastWorkspace).toBe('beta');
      expect(data.recent).toEqual(['beta', 'alpha']);
      const tasks = (await (
        await fetch(`${server2.url}/api/workspaces/alpha/tasks`)
      ).json()) as any;
      expect(tasks.tasks.map((t: any) => t.title)).toEqual(['В активном alpha']);
    } finally {
      await server2.close();
      await restarted.stop();
    }
    // ctx.cleanup() will call tracker.stop() again (idempotent) and remove the temp dir
    void base;
  });

  it('streams SSE per workspace', async () => {
    const { base, api } = await setup();
    const controller = new AbortController();
    const response = await fetch(`${base}/api/workspaces/beta/events`, {
      headers: { Accept: 'text/event-stream', Origin: 'dsh-app://app' },
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('dsh-app://app');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const readUntil = async (needle: string): Promise<string> => {
      const deadline = Date.now() + 4000;
      while (!buffer.includes(needle)) {
        if (Date.now() > deadline) throw new Error(`SSE timeout waiting for ${needle}: ${buffer}`);
        const chunk = await reader.read();
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      return buffer;
    };
    await readUntil('event: ready');
    await api('POST', '/api/workspaces/alpha/tasks', { title: 'Шум из alpha' });
    await api('POST', '/api/workspaces/beta/tasks', { title: 'Событие из beta' });
    const text = await readUntil('Событие из beta');
    expect(text).toContain('event: task.created');
    expect(text).not.toContain('Шум из alpha');
    controller.abort();
  });

  it('supports the workspace parameter and list_workspaces over MCP', async () => {
    const { base, api } = await setup();
    await api('POST', '/api/workspaces/alpha/tasks', {
      title: 'Альфа задача',
      priority: 'high',
    });
    await api('POST', '/api/workspaces/beta/tasks', {
      title: 'Бета задача',
      priority: 'critical',
    });

    const client = await connectMcp(base);
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name)).toContain('list_workspaces');
      expect(tools).toHaveLength(12);

      const listWs = jsonOf<{
        active: string;
        lastWorkspace: string | null;
        workspaces: Array<{
          id: string;
          name: string;
          active: boolean;
          projectDir: string;
          counts: any;
        }>;
      }>(await client.callTool({ name: 'list_workspaces', arguments: {} }));
      expect(listWs.workspaces.map((w) => w.id)).toEqual(['alpha', 'beta']);
      expect(listWs.active).toBe('alpha');
      expect(listWs.workspaces[0].active).toBe(true);
      expect(listWs.workspaces[0].projectDir).toContain('alpha');

      const activeList = jsonOf<{ tasks: Array<{ title: string }> }>(
        await client.callTool({ name: 'list_tasks', arguments: {} }),
      );
      expect(activeList.tasks.map((t) => t.title)).toEqual(['Альфа задача']);

      const betaList = jsonOf<{ tasks: Array<{ title: string }> }>(
        await client.callTool({ name: 'list_tasks', arguments: { workspace: 'beta' } }),
      );
      expect(betaList.tasks.map((t) => t.title)).toEqual(['Бета задача']);

      // workspace can be referenced by name too (case-insensitive)
      const byName = jsonOf<{ tasks: Array<{ title: string }> }>(
        await client.callTool({ name: 'list_tasks', arguments: { workspace: 'Beta' } }),
      );
      expect(byName.tasks.map((t) => t.title)).toEqual(['Бета задача']);

      const unknown = (await client.callTool({
        name: 'list_tasks',
        arguments: { workspace: 'nope' },
      })) as ToolCallResult;
      expect(unknown.isError).toBe(true);
      expect(textOf(unknown)).toContain('Workspace «nope» не найден');
      expect(textOf(unknown)).toContain('alpha');

      // each workspace has its own "one in_progress" claim slot
      const claimAlpha = jsonOf<{ claimed: boolean; task: { title: string } }>(
        await client.callTool({ name: 'claim_next_task', arguments: {} }),
      );
      expect(claimAlpha.claimed).toBe(true);
      expect(claimAlpha.task.title).toBe('Альфа задача');
      const claimBeta = jsonOf<{ claimed: boolean; task: { title: string } }>(
        await client.callTool({
          name: 'claim_next_task',
          arguments: { workspace: 'beta' },
        }),
      );
      expect(claimBeta.claimed).toBe(true);
      expect(claimBeta.task.title).toBe('Бета задача');
      const claimBetaAgain = jsonOf<{ claimed: boolean; reason: string }>(
        await client.callTool({
          name: 'claim_next_task',
          arguments: { workspace: 'beta' },
        }),
      );
      expect(claimBetaAgain.claimed).toBe(false);
      expect(claimBetaAgain.reason).toBe('already_in_progress');

      // opening beta in the UI makes it the default for the agent
      await api('POST', '/api/workspaces/beta/open');
      const afterOpen = jsonOf<{ tasks: Array<{ title: string; status: string }> }>(
        await client.callTool({ name: 'list_tasks', arguments: {} }),
      );
      expect(afterOpen.tasks.map((t) => t.title)).toEqual(['Бета задача']);
      expect(afterOpen.tasks[0].status).toBe('in_progress');
    } finally {
      await client.close();
    }
  });

  it('adds workspaces from the UI, persists them, deduplicates paths/ids and removes only added ones', async () => {
    const { base, api } = await setup();
    const extraDir = path.join(ctx!.dir, 'extra', 'my-game');
    await fs.mkdir(extraDir, { recursive: true });

    const added = await api('POST', '/api/workspaces', {
      projectDir: extraDir,
      name: 'My Game',
    });
    expect(added.status).toBe(201);
    expect(added.json.created).toBe(true);
    expect(added.json.workspace.id).toBe('my-game');
    expect(added.json.workspace.name).toBe('My Game');
    expect(added.json.workspace.source).toBe('state');
    expect(added.json.workspaces.map((w: any) => w.id)).toEqual(['alpha', 'beta', 'my-game']);
    // tasks/ structure was created for the new workspace
    expect(await fs.readdir(path.join(extraDir, 'tasks', 'items'))).toEqual([]);

    // adding the same directory again is idempotent
    const again = await api('POST', '/api/workspaces', { projectDir: extraDir });
    expect(again.status).toBe(200);
    expect(again.json.created).toBe(false);
    expect(again.json.workspace.id).toBe('my-game');
    expect(again.json.workspaces).toHaveLength(3);

    // same name, another directory → unique id suffix
    const otherDir = path.join(ctx!.dir, 'extra', 'my-game-two');
    await fs.mkdir(otherDir, { recursive: true });
    const second = await api('POST', '/api/workspaces', { projectDir: otherDir, name: 'My Game' });
    expect(second.status).toBe(201);
    expect(second.json.workspace.id).toBe('my-game-2');

    // invalid inputs
    const missing = await api('POST', '/api/workspaces', {
      projectDir: path.join(ctx!.dir, 'does-not-exist'),
    });
    expect(missing.status).toBe(400);
    expect(missing.json.error.code).toBe('VALIDATION_ERROR');
    const filePath = path.join(ctx!.dir, 'not-a-dir.txt');
    await fs.writeFile(filePath, 'x');
    const notDir = await api('POST', '/api/workspaces', { projectDir: filePath });
    expect(notDir.status).toBe(400);
    const noBody = await api('POST', '/api/workspaces', {});
    expect(noBody.status).toBe(400);

    // add tasks to the added workspace and open it
    await api('POST', '/api/workspaces/my-game/tasks', { title: 'Задача в добавленном' });
    const opened = await api('POST', '/api/workspaces/my-game/open');
    expect(opened.json.active).toBe('my-game');
    expect(opened.json.recent[0]).toBe('my-game');

    // persisted in the state file and restored after restart
    const state = JSON.parse(await fs.readFile(ctx!.config.stateFile, 'utf8'));
    expect(state.extraWorkspaces.map((w: any) => w.id)).toEqual(['my-game', 'my-game-2']);
    const config = ctx!.config;
    await server!.close();
    server = undefined;
    await ctx!.tracker.stop();
    const restarted = createTrackerApp({ config, logger: silentLogger });
    await restarted.start();
    const server2 = await listen(restarted);
    try {
      const data = (await (await fetch(`${server2.url}/api/workspaces`)).json()) as any;
      expect(data.workspaces.map((w: any) => w.id)).toEqual([
        'alpha',
        'beta',
        'my-game',
        'my-game-2',
      ]);
      expect(data.active).toBe('my-game');
      const tasks = (await (
        await fetch(`${server2.url}/api/workspaces/my-game/tasks`)
      ).json()) as any;
      expect(tasks.tasks.map((t: any) => t.title)).toEqual(['Задача в добавленном']);
    } finally {
      await server2.close();
      await restarted.stop();
    }
    void base;
  });

  it('removes only UI-added workspaces; config workspaces are protected', async () => {
    const { api } = await setup();
    const extraDir = path.join(ctx!.dir, 'extra', 'removable');
    await fs.mkdir(extraDir, { recursive: true });
    await api('POST', '/api/workspaces', { projectDir: extraDir, name: 'Removable' });
    await api('POST', '/api/workspaces/removable/open');
    expect((await api('GET', '/api/workspaces')).json.active).toBe('removable');

    const removed = await api('DELETE', '/api/workspaces/removable');
    expect(removed.status).toBe(200);
    expect(removed.json.workspaces.map((w: any) => w.id)).toEqual(['alpha', 'beta']);
    expect(removed.json.active).toBe('alpha');
    expect(removed.json.recent).not.toContain('removable');
    // files on disk are kept
    await expect(fs.access(path.join(extraDir, 'tasks'))).resolves.toBeUndefined();

    const again = await api('DELETE', '/api/workspaces/removable');
    expect(again.status).toBe(404);
    const protectedRes = await api('DELETE', '/api/workspaces/alpha');
    expect(protectedRes.status).toBe(403);
    expect(protectedRes.json.error.code).toBe('FORBIDDEN');
    // state no longer references the removed workspace
    const state = JSON.parse(await fs.readFile(ctx!.config.stateFile, 'utf8'));
    expect(state.extraWorkspaces).toEqual([]);
  });

  it('suggests DeepSeek Harness workspaces without importing them automatically', async () => {
    const { api } = await setup();
    const externalDir = path.join(ctx!.dir, 'external-project');
    await fs.mkdir(externalDir, { recursive: true });
    const alphaDir = ctx!.tracker.workspaces.getRuntime('alpha').workspace.projectDir;
    await fs.writeFile(
      ctx!.config.dshWorkspacesFile,
      JSON.stringify({
        tables: {
          workspaces: {
            w1: { path: alphaDir, title: 'Alpha DSH' },
            w2: { path: externalDir, title: 'External' },
            w3: { path: path.join(ctx!.dir, 'missing-dir'), title: 'Missing' },
          },
        },
      }),
    );
    const res = await api('GET', '/api/dsh/workspaces');
    expect(res.status).toBe(200);
    const available = res.json.available;
    expect(available.map((w: any) => w.title)).toEqual(['Alpha DSH', 'External']);
    const external = available.find((w: any) => w.title === 'External');
    expect(external).toMatchObject({ registered: false, path: externalDir });
    const alpha = available.find((w: any) => w.title === 'Alpha DSH');
    expect(alpha).toMatchObject({ registered: true, workspaceId: 'alpha' });

    // no auto-import happened
    expect((await api('GET', '/api/workspaces')).json.workspaces).toHaveLength(2);

    // adding from a suggestion
    const added = await api('POST', '/api/workspaces', {
      projectDir: external.path,
      name: 'External',
    });
    expect(added.status).toBe(201);
    const res2 = await api('GET', '/api/dsh/workspaces');
    const external2 = res2.json.available.find((w: any) => w.title === 'External');
    expect(external2).toMatchObject({ registered: true, workspaceId: 'external' });
  });

  it('cleans legacy manual status entries across all workspaces via the maintenance route', async () => {
    const { api } = await setup();
    const created = await api('POST', '/api/workspaces/alpha/tasks', { title: 'Alpha legacy' });
    const id = created.json.task.id as number;
    for (const ws of ['alpha', 'beta']) {
      const runtime = ctx!.tracker.workspaces.getRuntime(ws);
      const taskId =
        ws === 'alpha'
          ? id
          : (await api('POST', '/api/workspaces/beta/tasks', { title: 'Beta legacy' })).json.task
              .id;
      await runtime.store.runExclusive(async () => {
        await runtime.store.updateUnlocked(taskId, (current) => ({
          frontmatter: { ...current.frontmatter },
          description: current.description,
          criteria: current.criteria.map((c) => ({ ...c })),
          journal: [
            ...current.journal,
            {
              time: '2026-12-19T09:00:00.000Z',
              actor: 'human',
              type: 'status',
              text: 'inbox → todo',
              tools_used: [],
              attachments: [],
            },
            {
              time: '2026-12-19T09:01:00.000Z',
              actor: 'human',
              type: 'status',
              text: 'review → done',
              tools_used: [],
              attachments: [],
            },
          ],
        }));
      });
    }
    const cleaned = await api('POST', '/api/maintenance/cleanup-legacy-journal');
    expect(cleaned.status).toBe(200);
    expect(cleaned.json.removed).toBe(2);
    expect(cleaned.json.tasksChanged).toBe(2);
    expect(cleaned.json.workspaces).toEqual([
      { workspace: 'alpha', removed: 1, tasksChanged: 1 },
      { workspace: 'beta', removed: 1, tasksChanged: 1 },
    ]);
    for (const ws of ['alpha', 'beta']) {
      const tasks = await api('GET', `/api/workspaces/${ws}/tasks`);
      const statuses = tasks.json.tasks.flatMap((t: any) =>
        t.journal.filter((e: any) => e.type === 'status').map((e: any) => e.text),
      );
      expect(statuses).toEqual(['review → done']);
    }
    const again = await api('POST', '/api/maintenance/cleanup-legacy-journal');
    expect(again.json.removed).toBe(0);
  });
});
