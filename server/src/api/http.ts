import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { TrackerError, validationError } from '../errors.js';
import type { Logger } from '../logger.js';
import type { WorkspaceRuntime } from '../workspace.js';
import type { WorkspaceManager } from '../workspaces.js';
import { getAttachmentFile } from '../storage/attachments.js';
import { handleMcpRequest } from './mcp.js';

export interface HttpAppDeps {
  workspaces: WorkspaceManager;
  logger: Logger;
  agentToken: string | null;
  allowedOrigins: string[];
  webDistDir: string;
}

const LOOPBACK_ORIGIN = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;
/**
 * DeepSeek Harness Desktop serves its UI from the privileged `dsh-app://app`
 * custom scheme (Electron), not from the loopback HTTP server used by Web.
 */
const DSH_DESKTOP_ORIGIN = 'dsh-app://app';

function isAllowedOrigin(origin: string, extra: string[]): boolean {
  if (extra.includes(origin)) return true;
  if (origin === DSH_DESKTOP_ORIGIN) return true;
  return LOOPBACK_ORIGIN.test(origin);
}

function corsHeaders(origin: string | undefined, allowed: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
  if (origin && allowed) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function parseId(raw: string | undefined): number {
  if (!raw || !/^\d+$/.test(raw)) throw validationError('Некорректный id задачи');
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n <= 0) throw validationError('Некорректный id задачи');
  return n;
}

async function readJson(c: Context): Promise<unknown> {
  try {
    return (await c.req.json()) as unknown;
  } catch {
    throw validationError('Ожидается корректный JSON в теле запроса');
  }
}

function requireStringField(body: unknown, field: string): string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw validationError('Ожидается JSON-объект в теле запроса');
  }
  const value = (body as Record<string, unknown>)[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw validationError(`Поле ${field} обязательно и должно быть строкой`);
  }
  return value;
}

const STATIC_MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

const HTML_HEADERS: Record<string, string> = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-cache',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self' data:; object-src 'none'; base-uri 'self'; frame-ancestors 'self' http://127.0.0.1:* http://localhost:*",
};

function bearerMatches(header: string | undefined, token: string): boolean {
  const expected = `Bearer ${token}`;
  const actual = header ?? '';
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * Register the task/tools/scheduler/SSE routes for one workspace behind
 * `base` (`/api` for the legacy active-workspace routes or
 * `/api/workspaces/:wsId` for explicit workspace routes).
 */
function registerWorkspaceRoutes(
  app: Hono,
  base: string,
  resolve: (c: Context) => WorkspaceRuntime,
  withEvents: boolean,
): void {
  // ── tasks ────────────────────────────────────────────────────────────────
  app.get(`${base}/tasks`, async (c) => {
    const { service } = resolve(c);
    const status = c.req.query('status');
    const tag = c.req.query('tag');
    const aiRaw = c.req.query('ai_allowed');
    const search = c.req.query('search') ?? c.req.query('q');
    const limitRaw = c.req.query('limit');
    let aiAllowed: boolean | undefined;
    if (aiRaw !== undefined && aiRaw !== '') {
      if (['true', '1', 'ai'].includes(aiRaw)) aiAllowed = true;
      else if (['false', '0', 'human'].includes(aiRaw)) aiAllowed = false;
      else throw validationError('Параметр ai_allowed должен быть true или false');
    }
    let limit: number | undefined;
    if (limitRaw !== undefined && limitRaw !== '') {
      const n = Number(limitRaw);
      if (!Number.isInteger(n) || n <= 0)
        throw validationError('Параметр limit должен быть положительным целым');
      limit = n;
    }
    const result = await service.listTasksHuman({
      status: status || undefined,
      tag: tag || undefined,
      ai_allowed: aiAllowed,
      search: search || undefined,
      limit,
    });
    return c.json(result);
  });

  app.post(`${base}/tasks/bulk-ai-allowed`, async (c) => {
    const result = await resolve(c).service.bulkSetAiAllowedHuman(await readJson(c));
    return c.json(result);
  });

  app.post(`${base}/tasks`, async (c) => {
    const task = await resolve(c).service.createTaskHuman(await readJson(c));
    return c.json({ task }, 201);
  });

  app.get(`${base}/tasks/:id`, async (c) => {
    const task = await resolve(c).service.getTaskHuman(parseId(c.req.param('id')));
    return c.json({ task });
  });

  app.patch(`${base}/tasks/:id`, async (c) => {
    const task = await resolve(c).service.updateTaskHuman(
      parseId(c.req.param('id')),
      await readJson(c),
    );
    return c.json({ task });
  });

  app.delete(`${base}/tasks/:id`, async (c) => {
    const result = await resolve(c).service.deleteTaskHuman(parseId(c.req.param('id')));
    return c.json(result);
  });

  app.post(`${base}/tasks/:id/move`, async (c) => {
    const task = await resolve(c).service.moveTaskHuman(
      parseId(c.req.param('id')),
      await readJson(c),
    );
    return c.json({ task });
  });

  app.post(`${base}/tasks/:id/journal`, async (c) => {
    const task = await resolve(c).service.addJournalHuman(
      parseId(c.req.param('id')),
      await readJson(c),
    );
    return c.json({ task });
  });

  app.post(`${base}/tasks/:id/accept`, async (c) => {
    const task = await resolve(c).service.acceptTaskHuman(parseId(c.req.param('id')));
    return c.json({ task });
  });

  app.post(`${base}/tasks/:id/return`, async (c) => {
    const task = await resolve(c).service.returnTaskHuman(
      parseId(c.req.param('id')),
      await readJson(c),
    );
    return c.json({ task });
  });

  app.post(`${base}/tasks/:id/answer`, async (c) => {
    const task = await resolve(c).service.answerTaskHuman(
      parseId(c.req.param('id')),
      await readJson(c),
    );
    return c.json({ task });
  });

  app.post(`${base}/tasks/:id/attachments`, async (c) => {
    const runtime = resolve(c);
    const id = parseId(c.req.param('id'));
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      throw validationError('Ожидается multipart/form-data с полем file');
    }
    const file = form.get('file');
    if (!file || typeof file === 'string') {
      throw validationError('Поле file с файлом обязательно');
    }
    const blob = file as Blob & { name?: string };
    if (blob.size > runtime.service.maxAttachmentBytes) {
      throw new TrackerError(
        'ATTACH_TOO_LARGE',
        `Файл больше допустимого размера (${Math.round(runtime.service.maxAttachmentBytes / (1024 * 1024))} МБ).`,
        413,
      );
    }
    const buffer = Buffer.from(await blob.arrayBuffer());
    const captionRaw = form.get('caption');
    const caption = typeof captionRaw === 'string' ? captionRaw : undefined;
    const result = await runtime.service.uploadAttachmentHuman(
      id,
      blob.name || 'file',
      buffer,
      caption,
    );
    return c.json(result, 201);
  });

  app.get(`${base}/tasks/:id/attachments/:name`, async (c) => {
    const runtime = resolve(c);
    const id = parseId(c.req.param('id'));
    const name = c.req.param('name') ?? '';
    const { filePath, attachment } = getAttachmentFile(runtime.workspace.tasksDir, id, name);
    const data = await fsp.readFile(filePath);
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: {
        'Content-Type': attachment.mime,
        'Content-Length': String(data.length),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-cache',
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(attachment.name)}`,
      },
    });
  });

  // ── tools registry ───────────────────────────────────────────────────────
  app.get(`${base}/tools`, async (c) => {
    const overview = await resolve(c).service.getToolsOverviewHuman();
    return c.json(overview);
  });

  app.put(`${base}/tools/config`, async (c) => {
    const runtime = resolve(c);
    await runtime.service.setToolsConfigHuman(await readJson(c));
    const overview = await runtime.service.getToolsOverviewHuman();
    return c.json(overview);
  });

  // ── scheduler ────────────────────────────────────────────────────────────
  app.get(`${base}/scheduler`, async (c) => {
    return c.json(await resolve(c).scheduler.getStatus());
  });

  app.post(`${base}/scheduler/run`, async (c) => {
    const runtime = resolve(c);
    const created = await runtime.scheduler.checkOnce();
    return c.json({ created, status: await runtime.scheduler.getStatus() });
  });

  // ── SSE ──────────────────────────────────────────────────────────────────
  if (withEvents) {
    app.get(`${base}/events`, createSseHandler(resolve));
  }
}

function createSseHandler(
  resolve: (c: Context) => WorkspaceRuntime,
): (c: Context) => Response | Promise<Response> {
  return (c: Context) => {
    const runtime = resolve(c);
    return streamSSE(c, async (stream) => {
      let closed = false;
      let resolveAbort!: () => void;
      const aborted = new Promise<void>((resolveAbortPromise) => {
        resolveAbort = resolveAbortPromise;
      });
      const unsubscribe = runtime.bus.subscribe((event, data) => {
        if (closed) return;
        void stream.writeSSE({ event, data: JSON.stringify(data) }).catch(() => {});
      });
      const heartbeat = setInterval(() => {
        if (!closed) void stream.write(': ping\n\n').catch(() => {});
      }, 20_000);
      heartbeat.unref?.();
      stream.onAbort(() => {
        closed = true;
        unsubscribe();
        clearInterval(heartbeat);
        resolveAbort();
      });
      await stream.writeSSE({ event: 'ready', data: '{}' }).catch(() => {});
      await aborted;
    });
  };
}

export function createHttpApp(deps: HttpAppDeps): Hono {
  const { workspaces: manager, logger, agentToken, allowedOrigins, webDistDir } = deps;
  const app = new Hono();

  // ── CORS for the browser UI (including the DSH plugin page) ──────────────
  const corsMiddleware = async (
    c: Context,
    next: () => Promise<void>,
  ): Promise<Response | void> => {
    const origin = c.req.header('origin');
    const allowed = origin ? isAllowedOrigin(origin, allowedOrigins) : false;
    const headers = corsHeaders(origin, allowed);
    if (c.req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers });
    }
    await next();
    for (const [key, value] of Object.entries(headers)) {
      c.res.headers.set(key, value);
    }
  };
  app.use('/api/*', corsMiddleware);
  app.use('/events', corsMiddleware);

  // ── health ───────────────────────────────────────────────────────────────
  app.get('/api/health', (c) =>
    c.json({ ok: true, name: 'task-tracker', version: '1.1.0', time: new Date().toISOString() }),
  );

  // ── workspaces ───────────────────────────────────────────────────────────
  app.get('/api/workspaces', async (c) => {
    return c.json(await manager.listWorkspaces());
  });

  app.post('/api/workspaces', async (c) => {
    const body = await readJson(c);
    const projectDir = requireStringField(body, 'projectDir');
    const record = body as Record<string, unknown>;
    if (record.name !== undefined && typeof record.name !== 'string') {
      throw validationError('Поле name должно быть строкой');
    }
    if (record.tasksDir !== undefined && typeof record.tasksDir !== 'string') {
      throw validationError('Поле tasksDir должно быть строкой');
    }
    if (record.itemsPrivateMode !== undefined && typeof record.itemsPrivateMode !== 'boolean') {
      throw validationError('Поле itemsPrivateMode должно быть boolean');
    }
    const result = await manager.addWorkspace({
      projectDir,
      name: record.name as string | undefined,
      tasksDir: record.tasksDir as string | undefined,
      itemsPrivateMode: record.itemsPrivateMode as boolean | undefined,
    });
    return c.json(
      { ...result.data, created: result.created, workspace: result.workspace },
      result.created ? 201 : 200,
    );
  });

  app.post('/api/workspaces/:id/open', async (c) => {
    return c.json(await manager.openWorkspace(c.req.param('id') ?? ''));
  });

  app.put('/api/active-workspace', async (c) => {
    const body = await readJson(c);
    const workspace = requireStringField(body, 'workspace');
    return c.json(await manager.openWorkspace(workspace));
  });

  app.delete('/api/workspaces/:id', async (c) => {
    return c.json(await manager.removeWorkspace(c.req.param('id') ?? ''));
  });

  app.get('/api/dsh/workspaces', (c) => {
    return c.json({ available: manager.getDshWorkspaceSuggestions() });
  });

  // ── explicit workspace routes ────────────────────────────────────────────
  registerWorkspaceRoutes(
    app,
    '/api/workspaces/:wsId',
    (c) => manager.getRuntime(c.req.param('wsId') ?? ''),
    true,
  );

  // ── legacy active-workspace routes ───────────────────────────────────────
  registerWorkspaceRoutes(app, '/api', () => manager.getActiveRuntime(), false);
  app.get(
    '/events',
    createSseHandler(() => manager.getActiveRuntime()),
  );

  // ── MCP (streamable HTTP, agent actor) ───────────────────────────────────
  app.all('/mcp', async (c) => {
    if (agentToken && !bearerMatches(c.req.header('authorization'), agentToken)) {
      return new Response(
        JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Требуется Bearer-токен' } }),
        {
          status: 401,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'WWW-Authenticate': 'Bearer',
          },
        },
      );
    }
    try {
      return await handleMcpRequest(c.req.raw, manager, logger);
    } catch (error) {
      logger.error('mcp request failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      return c.json({ error: { code: 'INTERNAL_ERROR', message: 'Ошибка MCP-сервера' } }, 500);
    }
  });

  app.all('/api/*', (c) =>
    c.json({ error: { code: 'NOT_FOUND', message: 'Метод API не найден' } }, 404),
  );

  // ── web UI static files ──────────────────────────────────────────────────
  app.get('*', async (c) => {
    const urlPath = decodeURIComponent(new URL(c.req.url).pathname);
    if (urlPath === '/' || urlPath === '/index.html') {
      return serveIndex(c, webDistDir);
    }
    const safeRel = path
      .normalize(urlPath)
      .replace(/^([/\\])+/, '')
      .replace(/^(\.\.[/\\])+/, '');
    const candidate = path.resolve(webDistDir, safeRel);
    const distReal = path.resolve(webDistDir);
    if (candidate.startsWith(distReal + path.sep)) {
      try {
        const stat = await fsp.stat(candidate);
        if (stat.isFile()) {
          const data = await fsp.readFile(candidate);
          const mime =
            STATIC_MIME[path.extname(candidate).toLowerCase()] ?? 'application/octet-stream';
          return new Response(new Uint8Array(data), {
            status: 200,
            headers: {
              'Content-Type': mime,
              'X-Content-Type-Options': 'nosniff',
              'Cache-Control': urlPath.startsWith('/assets/')
                ? 'public, max-age=31536000, immutable'
                : 'no-cache',
            },
          });
        }
      } catch {
        // fall through to SPA index
      }
    }
    return serveIndex(c, webDistDir);
  });

  app.onError((error, c) => {
    if (error instanceof TrackerError) {
      return c.json(
        { error: { code: error.code, message: error.message, details: error.details } },
        error.status as 400,
      );
    }
    logger.error('http error', {
      error: error instanceof Error ? (error.stack ?? error.message) : String(error),
      path: c.req.path,
    });
    return c.json({ error: { code: 'INTERNAL_ERROR', message: 'Внутренняя ошибка сервера' } }, 500);
  });

  return app;
}

async function serveIndex(c: Context, webDistDir: string): Promise<Response> {
  try {
    const html = await fsp.readFile(path.join(webDistDir, 'index.html'), 'utf8');
    return new Response(html, { status: 200, headers: HTML_HEADERS });
  } catch {
    const message = `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Task Tracker</title>
<body style="font-family:system-ui;padding:2rem;line-height:1.5">
<h1>Task Tracker</h1>
<p>Веб-интерфейс ещё не собран. Выполните <code>npm run build</code> в корне трекера или запустите <code>npm run dev</code>.</p>
<p>API доступен: <a href="/api/health">/api/health</a>, MCP: <code>/mcp</code>.</p>
</body></html>`;
    return new Response(message, { status: 200, headers: HTML_HEADERS });
  }
}
