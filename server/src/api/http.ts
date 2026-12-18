import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { TrackerError, validationError } from '../errors.js';
import type { Logger } from '../logger.js';
import type { TrackerService } from '../core/service.js';
import type { EventBus } from '../events.js';
import type { RecurringScheduler } from '../storage/recurring.js';
import { getAttachmentFile } from '../storage/attachments.js';
import { handleMcpRequest } from './mcp.js';

export interface HttpAppDeps {
  service: TrackerService;
  bus: EventBus;
  scheduler: RecurringScheduler;
  logger: Logger;
  agentToken: string | null;
  allowedOrigins: string[];
  webDistDir: string;
  tasksDir: string;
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

export function createHttpApp(deps: HttpAppDeps): Hono {
  const { service, bus, scheduler, logger, agentToken, allowedOrigins, webDistDir, tasksDir } =
    deps;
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
    c.json({ ok: true, name: 'task-tracker', version: '1.0.0', time: new Date().toISOString() }),
  );

  // ── tasks ────────────────────────────────────────────────────────────────
  app.get('/api/tasks', async (c) => {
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

  app.post('/api/tasks/bulk-ai-allowed', async (c) => {
    const result = await service.bulkSetAiAllowedHuman(await readJson(c));
    return c.json(result);
  });

  app.post('/api/tasks', async (c) => {
    const task = await service.createTaskHuman(await readJson(c));
    return c.json({ task }, 201);
  });

  app.get('/api/tasks/:id', async (c) => {
    const task = await service.getTaskHuman(parseId(c.req.param('id')));
    return c.json({ task });
  });

  app.patch('/api/tasks/:id', async (c) => {
    const task = await service.updateTaskHuman(parseId(c.req.param('id')), await readJson(c));
    return c.json({ task });
  });

  app.delete('/api/tasks/:id', async (c) => {
    const result = await service.deleteTaskHuman(parseId(c.req.param('id')));
    return c.json(result);
  });

  app.post('/api/tasks/:id/move', async (c) => {
    const task = await service.moveTaskHuman(parseId(c.req.param('id')), await readJson(c));
    return c.json({ task });
  });

  app.post('/api/tasks/:id/journal', async (c) => {
    const task = await service.addJournalHuman(parseId(c.req.param('id')), await readJson(c));
    return c.json({ task });
  });

  app.post('/api/tasks/:id/accept', async (c) => {
    const task = await service.acceptTaskHuman(parseId(c.req.param('id')));
    return c.json({ task });
  });

  app.post('/api/tasks/:id/return', async (c) => {
    const task = await service.returnTaskHuman(parseId(c.req.param('id')), await readJson(c));
    return c.json({ task });
  });

  app.post('/api/tasks/:id/answer', async (c) => {
    const task = await service.answerTaskHuman(parseId(c.req.param('id')), await readJson(c));
    return c.json({ task });
  });

  app.post('/api/tasks/:id/attachments', async (c) => {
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
    if (blob.size > service.maxAttachmentBytes) {
      throw new TrackerError(
        'ATTACH_TOO_LARGE',
        `Файл больше допустимого размера (${Math.round(service.maxAttachmentBytes / (1024 * 1024))} МБ).`,
        413,
      );
    }
    const buffer = Buffer.from(await blob.arrayBuffer());
    const captionRaw = form.get('caption');
    const caption = typeof captionRaw === 'string' ? captionRaw : undefined;
    const result = await service.uploadAttachmentHuman(id, blob.name || 'file', buffer, caption);
    return c.json(result, 201);
  });

  app.get('/api/tasks/:id/attachments/:name', async (c) => {
    const id = parseId(c.req.param('id'));
    const name = c.req.param('name') ?? '';
    const { filePath, attachment } = getAttachmentFile(tasksDir, id, name);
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
  app.get('/api/tools', async (c) => {
    const overview = await service.getToolsOverviewHuman();
    return c.json(overview);
  });

  app.put('/api/tools/config', async (c) => {
    await service.setToolsConfigHuman(await readJson(c));
    const overview = await service.getToolsOverviewHuman();
    return c.json(overview);
  });

  // ── scheduler ────────────────────────────────────────────────────────────
  app.get('/api/scheduler', async (c) => {
    return c.json(await scheduler.getStatus());
  });

  app.post('/api/scheduler/run', async (c) => {
    const created = await scheduler.checkOnce();
    return c.json({ created, status: await scheduler.getStatus() });
  });

  // ── SSE ──────────────────────────────────────────────────────────────────
  app.get('/events', (c) =>
    streamSSE(c, async (stream) => {
      let closed = false;
      let resolveAbort!: () => void;
      const aborted = new Promise<void>((resolve) => {
        resolveAbort = resolve;
      });
      const unsubscribe = bus.subscribe((event, data) => {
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
    }),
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
      return await handleMcpRequest(c.req.raw, service, logger);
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
