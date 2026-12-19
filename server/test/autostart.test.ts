import { afterEach, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { apply } from '../../dsh/task-tracker/index.js';

const FIXTURE = `const http = require('node:http');
const port = Number(process.argv[2]);
const server = http.createServer((req, res) => {
  if (req.url === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  } else {
    res.writeHead(404);
    res.end();
  }
});
server.listen(port, '127.0.0.1', () => {
  process.on('SIGTERM', () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 300).unref();
  });
});
`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function healthy(url: string): Promise<boolean> {
  try {
    const response = await fetch(`${url}/api/health`);
    return response.ok;
  } catch {
    return false;
  }
}

async function waitUntil(check: () => boolean | Promise<boolean>, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await sleep(80);
  }
  throw new Error('waitUntil timed out');
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('DSH host autostart plugin', () => {
  const dirs: string[] = [];
  const external: ChildProcess[] = [];

  afterEach(async () => {
    for (const child of external.splice(0)) {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    for (const dir of dirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  async function setup(): Promise<{
    dir: string;
    port: number;
    url: string;
    config: Record<string, unknown>;
  }> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tracker-autostart-'));
    dirs.push(dir);
    await fs.writeFile(path.join(dir, 'fixture-server.cjs'), FIXTURE);
    const port = await freePort();
    const url = `http://127.0.0.1:${port}`;
    return {
      dir,
      port,
      url,
      config: {
        autoStart: true,
        projectDir: dir,
        url,
        command: process.execPath,
        args: [path.join(dir, 'fixture-server.cjs'), String(port)],
        stateFile: path.join(dir, 'state.json'),
        logFile: path.join(dir, 'server.log'),
        startTimeoutMs: 8000,
      },
    };
  }

  function fakeContext(): { ctx: Record<string, unknown>; cleanup: () => Promise<void> } {
    let cleanupFn: (() => unknown) | undefined;
    return {
      ctx: {
        effect(callback: () => unknown) {
          cleanupFn = callback() as () => unknown;
          return () => {};
        },
      },
      cleanup: async () => {
        await cleanupFn?.();
      },
    };
  }

  it('starts the server via the configured command, records state and stops it on cleanup', async () => {
    const { dir, url, config } = await setup();
    const { ctx, cleanup } = fakeContext();
    apply(ctx, config);
    await waitUntil(() => healthy(url));
    const stateFile = path.join(dir, 'state.json');
    const state = JSON.parse(await fs.readFile(stateFile, 'utf8'));
    expect(state.pid).toBeGreaterThan(0);
    expect(state.url).toBe(url);
    expect(pidAlive(state.pid)).toBe(true);

    await cleanup();
    await waitUntil(async () => !(await healthy(url)));
    expect(pidAlive(state.pid)).toBe(false);
    await expect(fs.access(stateFile)).rejects.toThrow();
  });

  it('does not start or stop a server that was already running outside DSH', async () => {
    const { dir, url, config } = await setup();
    const fixture = spawn(
      process.execPath,
      [path.join(dir, 'fixture-server.cjs'), String(new URL(url).port)],
      {
        stdio: 'ignore',
        detached: true,
      },
    );
    fixture.unref();
    external.push(fixture);
    await waitUntil(() => healthy(url));

    const { ctx, cleanup } = fakeContext();
    apply(ctx, config);
    await sleep(700);
    // no state file: the plugin does not claim an externally started server
    await expect(fs.access(path.join(dir, 'state.json'))).rejects.toThrow();
    await cleanup();
    await sleep(300);
    expect(await healthy(url)).toBe(true);
  });

  it('adopts a server left over from a previous DSH start and stops it on cleanup (POSIX)', async () => {
    if (process.platform === 'win32') return;
    const { dir, url, config } = await setup();
    const fixture = spawn(
      process.execPath,
      [path.join(dir, 'fixture-server.cjs'), String(new URL(url).port)],
      {
        stdio: 'ignore',
        detached: true,
      },
    );
    fixture.unref();
    external.push(fixture);
    await waitUntil(() => healthy(url));
    await fs.writeFile(
      path.join(dir, 'state.json'),
      JSON.stringify({
        pid: fixture.pid,
        groupPid: fixture.pid,
        projectDir: dir,
        url,
        startedAt: new Date().toISOString(),
      }),
    );

    const { ctx, cleanup } = fakeContext();
    apply(ctx, config);
    await sleep(600);
    await cleanup();
    await waitUntil(async () => !(await healthy(url)));
    expect(fixture.pid ? pidAlive(fixture.pid) : false).toBe(false);
    await expect(fs.access(path.join(dir, 'state.json'))).rejects.toThrow();
  });

  it('does nothing when autoStart is disabled', async () => {
    const { dir, url, config } = await setup();
    const { ctx, cleanup } = fakeContext();
    apply(ctx, { ...config, autoStart: false });
    await sleep(400);
    expect(await healthy(url)).toBe(false);
    await expect(fs.access(path.join(dir, 'state.json'))).rejects.toThrow();
    await cleanup();
  });
});
