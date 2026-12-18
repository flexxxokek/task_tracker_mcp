import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createTestTracker, listen, type RunningServer, type TestTracker } from './helpers.js';

interface ToolCallResult {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

function textOf(result: unknown): string {
  const r = result as ToolCallResult;
  return r.content.map((c) => c.text ?? '').join('\n');
}

function jsonOf<T = Record<string, unknown>>(result: unknown): T {
  return JSON.parse(textOf(result)) as T;
}

async function connectMcp(url: string, token?: string): Promise<Client> {
  const client = new Client({ name: 'tracker-test-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
    requestInit: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
  });
  await client.connect(transport);
  return client;
}

describe('HTTP API', () => {
  let ctx: TestTracker;
  let server: RunningServer;
  const url = () => server.url;
  const api = async (
    method: string,
    p: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => {
    const response = await fetch(`${url()}${p}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return {
      status: response.status,
      json: json as Record<string, any>,
      headers: response.headers,
    };
  };

  beforeEach(async () => {
    ctx = await createTestTracker();
    server = await listen(ctx.tracker);
  });
  afterEach(async () => {
    await server.close();
    await ctx.cleanup();
  });

  it('serves health, CRUD, move, journal, review/blocked actions', async () => {
    const health = await api('GET', '/api/health');
    expect(health.status).toBe(200);
    expect(health.json.ok).toBe(true);

    const created = await api('POST', '/api/tasks', {
      title: 'Задача из UI',
      description: 'Описание',
      priority: 'high',
      tags: ['ui'],
      criteria: ['first', 'second'],
    });
    expect(created.status).toBe(201);
    const id = created.json.task.id as number;
    expect(created.json.task.status).toBe('todo');
    expect(created.json.task.attachments).toEqual([]);

    const list = await api('GET', '/api/tasks?status=todo&tag=ui&search=UI');
    expect(list.json.tasks).toHaveLength(1);
    expect(list.json.invalid).toEqual([]);

    const patched = await api('PATCH', `/api/tasks/${id}`, {
      title: 'Обновлённая',
      criteria: [
        { text: 'first', checked: true },
        { text: 'second', checked: false },
      ],
      tool_hints: { 'godot-mcp': { mode: 'recommend', required: true } },
      tool_hint_note: 'Скриншот',
    });
    expect(patched.json.task.title).toBe('Обновлённая');
    expect(patched.json.task.criteria[0].checked).toBe(true);

    const moved = await api('POST', `/api/tasks/${id}/move`, { status: 'in_progress', order: 77 });
    expect(moved.json.task.status).toBe('in_progress');
    expect(moved.json.task.order).toBe(77);

    const journal = await api('POST', `/api/tasks/${id}/journal`, {
      type: 'comment',
      text: 'Комментарий человека',
    });
    expect(journal.json.task.journal.at(-1)).toMatchObject({ type: 'comment', actor: 'human' });

    await api('POST', `/api/tasks/${id}/move`, { status: 'blocked' });
    const answered = await api('POST', `/api/tasks/${id}/answer`, { answer: 'Так' });
    expect(answered.json.task.status).toBe('todo');
    expect(answered.json.task.journal.at(-1)).toMatchObject({ type: 'answer', text: 'Так' });

    await api('POST', `/api/tasks/${id}/move`, { status: 'review' });
    const returned = await api('POST', `/api/tasks/${id}/return`, { comment: 'Поправь' });
    expect(returned.json.task.status).toBe('todo');
    expect(returned.json.task.journal.at(-1)).toMatchObject({ type: 'feedback', text: 'Поправь' });

    await api('POST', `/api/tasks/${id}/move`, { status: 'review' });
    const accepted = await api('POST', `/api/tasks/${id}/accept`);
    expect(accepted.json.task.status).toBe('done');

    const bulk = await api('POST', '/api/tasks/bulk-ai-allowed', {
      ids: [id],
      ai_allowed: false,
    });
    expect(bulk.status).toBe(200);
    expect(bulk.json.tasks[0].ai_allowed).toBe(false);

    const deleted = await api('DELETE', `/api/tasks/${id}`);
    expect(deleted.json.deleted).toBe(true);
    const missing = await api('GET', `/api/tasks/${id}`);
    expect(missing.status).toBe(404);
    expect(missing.json.error.code).toBe('NOT_FOUND');
  });

  it('validates input and returns structured errors', async () => {
    const bad = await api('POST', '/api/tasks', { title: '  ' });
    expect(bad.status).toBe(400);
    expect(bad.json.error.code).toBe('VALIDATION_ERROR');
    const badJson = await fetch(`${url()}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{oops',
    });
    expect(badJson.status).toBe(400);
    const notFound = await api('GET', '/api/tasks/12345');
    expect(notFound.status).toBe(404);
    const unknown = await api('GET', '/api/unknown');
    expect(unknown.status).toBe(404);
    expect(unknown.json.error.code).toBe('NOT_FOUND');
  });

  it('allows CORS for loopback origins (DSH page) and not for others', async () => {
    const allowed = await api('GET', '/api/tasks', undefined, {
      Origin: 'http://127.0.0.1:40649',
    });
    expect(allowed.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:40649');
    expect(allowed.headers.get('vary')).toContain('Origin');
    const localhost = await api('GET', '/api/tasks', undefined, {
      Origin: 'http://localhost:5173',
    });
    expect(localhost.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    // DeepSeek Harness Desktop window origin (Electron custom scheme)
    const desktop = await api('GET', '/api/tasks', undefined, { Origin: 'dsh-app://app' });
    expect(desktop.headers.get('access-control-allow-origin')).toBe('dsh-app://app');
    const desktopPreflight = await fetch(`${url()}/api/tasks`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'dsh-app://app',
        'Access-Control-Request-Method': 'PATCH',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    expect(desktopPreflight.status).toBe(204);
    expect(desktopPreflight.headers.get('access-control-allow-origin')).toBe('dsh-app://app');
    const otherScheme = await api('GET', '/api/tasks', undefined, {
      Origin: 'dsh-app://something-else',
    });
    expect(otherScheme.headers.get('access-control-allow-origin')).toBeNull();
    const preflight = await fetch(`${url()}/api/tasks`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://127.0.0.1:40649',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:40649');
    expect(preflight.headers.get('access-control-allow-methods')).toContain('POST');

    const denied = await api('GET', '/api/tasks', undefined, { Origin: 'http://evil.example' });
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
    const deniedPreflight = await fetch(`${url()}/api/tasks`, {
      method: 'OPTIONS',
      headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'POST' },
    });
    expect(deniedPreflight.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('uploads and serves attachments', async () => {
    const created = await api('POST', '/api/tasks', { title: 'С вложением' });
    const id = created.json.task.id as number;
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/png' }), 'pic.png');
    form.append('caption', 'Скриншот');
    const upload = await fetch(`${url()}/api/tasks/${id}/attachments`, {
      method: 'POST',
      body: form,
    });
    expect(upload.status).toBe(201);
    const uploadJson = (await upload.json()) as { attachment: { name: string; path: string } };
    expect(uploadJson.attachment.path).toBe(`attachments/${id}/pic.png`);
    const file = await fetch(`${url()}/api/tasks/${id}/attachments/pic.png`);
    expect(file.status).toBe(200);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(file.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));

    const task = await api('GET', `/api/tasks/${id}`);
    expect(task.json.task.attachments[0]).toMatchObject({
      name: 'pic.png',
      caption: 'Скриншот',
      kind: 'image',
    });

    const traversal = await api(
      'GET',
      `/api/tasks/${id}/attachments/${encodeURIComponent('../secret.txt')}`,
    );
    expect(traversal.status).toBe(404);
    const badType = new FormData();
    badType.append('file', new Blob(['x'], { type: 'text/html' }), 'evil.html');
    const badUpload = await fetch(`${url()}/api/tasks/${id}/attachments`, {
      method: 'POST',
      body: badType,
    });
    expect(badUpload.status).toBe(415);
  });

  it('rejects oversized uploads', async () => {
    await ctx.cleanup();
    server.close();
    ctx = await createTestTracker({ maxAttachmentBytes: 8 });
    server = await listen(ctx.tracker);
    const created = await api('POST', '/api/tasks', { title: 'Лимит' });
    const id = created.json.task.id as number;
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(20)], { type: 'text/plain' }), 'big.txt');
    const upload = await fetch(`${url()}/api/tasks/${id}/attachments`, {
      method: 'POST',
      body: form,
    });
    expect(upload.status).toBe(413);
    expect(((await upload.json()) as { error: { code: string } }).error.code).toBe(
      'ATTACH_TOO_LARGE',
    );
  });

  it('serves tools overview/config and scheduler status', async () => {
    const tools = await api('GET', '/api/tools');
    expect(tools.status).toBe(200);
    expect(tools.json.snapshot).toBeNull();
    expect(tools.json.config).toEqual({ tools: {}, tag_rules: {} });
    const saved = await api('PUT', '/api/tools/config', {
      tools: { 'godot-mcp': { mode: 'recommend', note: 'Нужно' } },
      tag_rules: { ui: ['godot-mcp'] },
    });
    expect(saved.status).toBe(200);
    expect(saved.json.config.tools['godot-mcp'].mode).toBe('recommend');
    expect(saved.json.config.tag_rules.ui).toEqual(['godot-mcp']);
    const scheduler = await api('GET', '/api/scheduler');
    expect(scheduler.status).toBe(200);
    expect(scheduler.json.running).toBe(false);
    const run = await api('POST', '/api/scheduler/run');
    expect(run.status).toBe(200);
    expect(Array.isArray(run.json.created)).toBe(true);
  });

  it('serves the built web UI and SPA fallback with safe headers', async () => {
    await fs.mkdir(path.join(ctx.config.webDistDir, 'assets'), { recursive: true });
    await fs.writeFile(
      path.join(ctx.config.webDistDir, 'index.html'),
      '<!doctype html><title>Tracker</title>',
    );
    await fs.writeFile(path.join(ctx.config.webDistDir, 'assets', 'app.js'), 'console.log(1)');
    const index = await fetch(`${url()}/`);
    expect(index.status).toBe(200);
    expect(await index.text()).toContain('Tracker');
    expect(index.headers.get('content-security-policy')).toContain('frame-ancestors');
    expect(index.headers.get('content-security-policy')).toContain('http://127.0.0.1:*');
    const asset = await fetch(`${url()}/assets/app.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toContain('javascript');
    const spa = await fetch(`${url()}/some/deep/link`);
    expect(await spa.text()).toContain('Tracker');
    const escape = await fetch(`${url()}/..%2f..%2fpackage.json`);
    expect(await escape.text()).not.toContain('"name": "task-tracker"');
  });

  it('streams task events over SSE', async () => {
    const controller = new AbortController();
    const response = await fetch(`${url()}/events`, {
      headers: { Accept: 'text/event-stream', Origin: 'http://127.0.0.1:40649' },
      signal: controller.signal,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:40649');
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const readUntil = async (needle: string): Promise<string> => {
      const deadline = Date.now() + 4000;
      while (!buffer.includes(needle)) {
        if (Date.now() > deadline) throw new Error(`SSE timeout waiting for ${needle}: ${buffer}`);
        const chunk = await Promise.race([
          reader.read(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('SSE read timeout')), 2000),
          ),
        ]);
        if (chunk.done) break;
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      return buffer;
    };
    await readUntil('event: ready');
    await api('POST', '/api/tasks', { title: 'SSE задача' });
    const text = await readUntil('event: task.created');
    expect(text).toContain('event: task.created');
    expect(text).toContain('SSE задача');
    controller.abort();
  });
});

describe('MCP endpoint', () => {
  let ctx: TestTracker;
  let server: RunningServer;
  let client: Client;
  const url = () => server.url;
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<ToolCallResult> =>
    (await client.callTool({ name, arguments: args })) as ToolCallResult;

  beforeEach(async () => {
    ctx = await createTestTracker();
    server = await listen(ctx.tracker);
    client = await connectMcp(url());
  });
  afterEach(async () => {
    await client.close().catch(() => {});
    await server.close();
    await ctx.cleanup();
  });

  it('exposes all 13 tools with descriptions and schemas', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        'add_note',
        'attach',
        'block_task',
        'check_criterion',
        'claim_next_task',
        'claim_task',
        'create_task',
        'get_task',
        'get_tools_overview',
        'list_tasks',
        'list_workspaces',
        'submit_for_review',
        'validate_tools_snapshot',
      ].sort(),
    );
    for (const tool of tools) {
      expect(tool.description?.length ?? 0).toBeGreaterThan(30);
      expect(tool.inputSchema.type).toBe('object');
    }
  });

  it('runs the complete agent workflow through real MCP calls', async () => {
    // human creates a task through the HTTP API
    const created = await fetch(`${url()}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Патрулирование врагов',
        description: 'Враг ходит между точками',
        priority: 'high',
        criteria: ['ходит', 'разворачивается'],
      }),
    });
    const taskId = ((await created.json()) as { task: { id: number } }).task.id;

    const list = jsonOf<{ tasks: Array<{ id: number }>; count: number }>(
      await call('list_tasks', {}),
    );
    expect(list.tasks.map((t) => t.id)).toEqual([taskId]);

    const claim = jsonOf<{
      claimed: boolean;
      task: { id: number; status: string; criteria: unknown[] };
      tools: { warnings: string[]; text: string };
      feedback: unknown[];
    }>(await call('claim_next_task', {}));
    expect(claim.claimed).toBe(true);
    expect(claim.task.id).toBe(taskId);
    expect(claim.task.status).toBe('in_progress');
    expect(claim.tools.warnings.join(' ')).toContain('Снимок инструментов отсутствует');
    expect(claim.feedback).toEqual([]);

    const second = jsonOf<{ claimed: boolean; reason: string }>(await call('claim_next_task', {}));
    expect(second.claimed).toBe(false);
    expect(second.reason).toBe('already_in_progress');

    const note = jsonOf<{ ok: boolean }>(
      await call('add_note', { id: taskId, text: 'Начал работу', tools_used: ['godot-mcp'] }),
    );
    expect(note.ok).toBe(true);

    const crit = jsonOf<{ criteria: Array<{ checked: boolean }> }>(
      await call('check_criterion', { id: taskId, index: 1 }),
    );
    expect(crit.criteria[0].checked).toBe(true);

    // attach a real file from the project
    await fs.writeFile(
      path.join(ctx.projectDir, 'shot.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    );
    const attached = jsonOf<{ path: string }>(
      await call('attach', { id: taskId, path: 'shot.png', caption: 'Сцена' }),
    );
    expect(attached.path).toBe(`attachments/${taskId}/shot.png`);

    const submitted = jsonOf<{
      status: string;
      warnings: string[];
    }>(
      await call('submit_for_review', {
        id: taskId,
        summary: 'Враг патрулирует',
        attachment_paths: [attached.path],
      }),
    );
    expect(submitted.status).toBe('review');
    expect(submitted.warnings.join(' ')).toContain('Не отмечены критерии');

    // human returns the task with a comment
    const returned = await fetch(`${url()}/api/tasks/${taskId}/return`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comment: 'Враг застревает у края' }),
    });
    expect(returned.status).toBe(200);

    const claim2 = jsonOf<{
      claimed: boolean;
      feedback: Array<{ type: string; text: string }>;
      task: { journal: Array<{ type: string; tools_used: string[] }> };
    }>(await call('claim_next_task', {}));
    expect(claim2.claimed).toBe(true);
    expect(
      claim2.feedback.some((e) => e.type === 'feedback' && e.text === 'Враг застревает у края'),
    ).toBe(true);
    expect(
      claim2.task.journal.some((e) => e.type === 'note' && e.tools_used.includes('godot-mcp')),
    ).toBe(true);

    // block the task with a question; human answers
    const blocked = jsonOf<{ status: string }>(
      await call('block_task', { id: taskId, question: 'Где край платформы?' }),
    );
    expect(blocked.status).toBe('blocked');
    await fetch(`${url()}/api/tasks/${taskId}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answer: 'Используй tilemap' }),
    });
    const claim3 = jsonOf<{ claimed: boolean; feedback: Array<{ type: string; text: string }> }>(
      await call('claim_next_task', {}),
    );
    expect(claim3.feedback.some((e) => e.type === 'answer' && e.text === 'Используй tilemap')).toBe(
      true,
    );

    // agent cannot finish: submit again, then only human accept makes it done
    await call('submit_for_review', { id: taskId, summary: 'Готово' });
    const reviewTask = jsonOf<{ status: string }>(await call('get_task', { id: taskId }));
    expect(reviewTask.status).toBe('review');
  });

  it('hides ai_allowed=false tasks with the same not-found error as missing ids', async () => {
    const hiddenRes = await fetch(`${url()}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Секрет', ai_allowed: false, priority: 'critical' }),
    });
    const hiddenId = ((await hiddenRes.json()) as { task: { id: number } }).task.id;
    await fetch(`${url()}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Видимая', priority: 'low' }),
    });

    const list = jsonOf<{ tasks: Array<{ title: string }> }>(await call('list_tasks', {}));
    expect(list.tasks.map((t) => t.title)).toEqual(['Видимая']);

    const hidden = await call('get_task', { id: hiddenId });
    const missing = await call('get_task', { id: 424242 });
    expect(hidden.isError).toBe(true);
    expect(missing.isError).toBe(true);
    const normalize = (s: string): string => s.replace(/\d+/g, '<id>');
    expect(normalize(textOf(hidden))).toBe(normalize(textOf(missing)));

    for (const [tool, args] of [
      ['add_note', { id: hiddenId, text: 'x' }],
      ['check_criterion', { id: hiddenId, index: 1 }],
      ['attach', { id: hiddenId, path: 'shot.png' }],
      ['submit_for_review', { id: hiddenId, summary: 'x' }],
      ['block_task', { id: hiddenId, question: 'x' }],
    ] as const) {
      const res = await call(tool, args as Record<string, unknown>);
      expect(res.isError, tool).toBe(true);
      expect(textOf(res)).toBe(`Задача с id=${hiddenId} не найдена.`);
    }

    const claim = jsonOf<{ claimed: boolean; task: { title: string } }>(
      await call('claim_next_task', {}),
    );
    expect(claim.claimed).toBe(true);
    expect(claim.task.title).toBe('Видимая');
  });

  it('claim_task claims a specific todo task by id over MCP', async () => {
    const a = await fetch(`${url()}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Низкий приоритет', priority: 'low' }),
    });
    const aId = ((await a.json()) as { task: { id: number } }).task.id;
    const b = await fetch(`${url()}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Критичная задача', priority: 'critical' }),
    });
    const bId = ((await b.json()) as { task: { id: number } }).task.id;

    const claimedA = jsonOf<{
      claimed: boolean;
      task: { id: number; status: string };
      tools: { text: string };
      feedback: unknown[];
    }>(await call('claim_task', { id: aId }));
    expect(claimedA.claimed).toBe(true);
    expect(claimedA.task.id).toBe(aId);
    expect(claimedA.task.status).toBe('in_progress');
    expect(claimedA.tools.text).toContain('## Инструменты');
    expect(claimedA.feedback).toEqual([]);

    // even the critical task cannot be taken while another task is in progress
    const other = jsonOf<{ claimed: boolean; reason: string; message: string }>(
      await call('claim_task', { id: bId }),
    );
    expect(other.claimed).toBe(false);
    expect(other.reason).toBe('already_in_progress');
    expect(other.message).toContain(String(aId));

    // review/done tasks are rejected with a clear message
    await call('submit_for_review', { id: aId, summary: 'Готово' });
    const review = jsonOf<{ claimed: boolean; reason: string; message: string }>(
      await call('claim_task', { id: aId }),
    );
    expect(review.claimed).toBe(false);
    expect(review.reason).toBe('not_todo');
    expect(review.message).toContain('todo');
  });

  it('create_task checks similar titles and force creates an inbox card', async () => {
    await fetch(`${url()}/api/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Патрулирование врагов' }),
    });
    const refused = jsonOf<{ created: boolean; similar: Array<{ id: number }> }>(
      await call('create_task', { title: 'Патрулирование врага' }),
    );
    expect(refused.created).toBe(false);
    expect(refused.similar).toHaveLength(1);
    const forced = jsonOf<{ created: boolean; task: { status: string; created_by: string } }>(
      await call('create_task', { title: 'Патрулирование врага', force: true, priority: 'high' }),
    );
    expect(forced.created).toBe(true);
    expect(forced.task.status).toBe('inbox');
    expect(forced.task.created_by).toBe('agent');
  });

  it('validates tools snapshot and reports warnings through MCP', async () => {
    const snapshotPath = path.join(ctx.tasksDir, 'tools-snapshot.json');
    const snapshot = {
      schema_version: 1,
      generated_at: new Date().toISOString(),
      generated_by: 'deepseek-harness',
      items: [{ name: 'godot-mcp', type: 'mcp', description: '', status: 'available' }],
    };
    await fs.writeFile(snapshotPath, JSON.stringify(snapshot));
    const valid = jsonOf<{ valid: boolean }>(await call('validate_tools_snapshot', {}));
    expect(valid.valid).toBe(true);
    const overview = jsonOf<{ snapshot: { items: unknown[] }; snapshot_errors: string[] }>(
      await call('get_tools_overview', {}),
    );
    expect(overview.snapshot.items).toHaveLength(1);
    expect(overview.snapshot_errors).toEqual([]);

    await fs.writeFile(snapshotPath, '{"schema_version": 1}');
    const invalid = jsonOf<{ valid: boolean; errors: string[] }>(
      await call('validate_tools_snapshot', {}),
    );
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.length).toBeGreaterThan(0);
    const overview2 = jsonOf<{
      snapshot: { items: unknown[] } | null;
      snapshot_errors: string[];
    }>(await call('get_tools_overview', {}));
    expect(overview2.snapshot).not.toBeNull();
    expect(overview2.snapshot_errors.length).toBeGreaterThan(0);
  });

  it('supports an optional bearer token on /mcp only', async () => {
    await client.close();
    server.close();
    ctx = await createTestTracker({ agentToken: 'super-secret' });
    server = await listen(ctx.tracker);
    // API remains open
    const health = await fetch(`${url()}/api/health`);
    expect(health.status).toBe(200);
    // no token → 401
    const unauthorized = await fetch(`${url()}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
    });
    expect(unauthorized.status).toBe(401);
    const wrong = await fetch(`${url()}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: 'Bearer nope',
      },
      body: JSON.stringify({}),
    });
    expect(wrong.status).toBe(401);
    // correct token works through the real MCP client
    client = await connectMcp(url(), 'super-secret');
    const { tools } = await client.listTools();
    expect(tools).toHaveLength(13);
  });
});
