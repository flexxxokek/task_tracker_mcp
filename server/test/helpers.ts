import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { createTrackerApp, type TrackerApp } from '../src/app.js';
import { silentLogger } from '../src/logger.js';
import type { TrackerConfig } from '../src/config.js';

export interface TestTracker {
  tracker: TrackerApp;
  dir: string;
  projectDir: string;
  tasksDir: string;
  config: TrackerConfig;
  cleanup: () => Promise<void>;
}

export async function createTestTracker(
  overrides: Partial<TrackerConfig> = {},
  options: { now?: () => Date; schedulerEnabled?: boolean } = {},
): Promise<TestTracker> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tracker-test-'));
  const projectDir = path.join(dir, 'project');
  const tasksDir = path.join(projectDir, 'tasks');
  await fs.mkdir(projectDir, { recursive: true });
  const config: TrackerConfig = {
    projectDir,
    tasksDir,
    host: '127.0.0.1',
    port: 0,
    agentToken: null,
    snapshotMaxAgeHours: 30,
    similarityThreshold: 0.6,
    itemsPrivateMode: false,
    maxAttachmentBytes: 10 * 1024 * 1024,
    allowedOrigins: [],
    logLevel: 'error',
    webDistDir: path.join(dir, 'web-dist'),
    configPath: path.join(dir, 'tracker.config.json'),
    ...overrides,
  };
  const tracker = createTrackerApp({
    config,
    logger: silentLogger,
    now: options.now,
    schedulerEnabled: options.schedulerEnabled ?? false,
  });
  await tracker.start();
  return {
    tracker,
    dir,
    projectDir,
    tasksDir,
    config,
    cleanup: async () => {
      await tracker.stop();
      await fs.rm(dir, { recursive: true, force: true });
    },
  };
}

export interface RunningServer {
  url: string;
  close: () => Promise<void>;
}

export async function listen(tracker: TrackerApp): Promise<RunningServer> {
  const server = serve({ fetch: tracker.app.fetch, hostname: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

export async function waitFor(
  check: () => boolean | Promise<boolean>,
  timeoutMs = 3000,
  intervalMs = 50,
): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error('waitFor timed out');
}
