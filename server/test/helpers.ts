import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { createTrackerApp, type TrackerApp } from '../src/app.js';
import { silentLogger } from '../src/logger.js';
import type { TrackerConfig, WorkspaceConfig } from '../src/config.js';

export interface TestTracker {
  tracker: TrackerApp;
  dir: string;
  projectDir: string;
  tasksDir: string;
  config: TrackerConfig;
  cleanup: () => Promise<void>;
}

export interface TestWorkspaceOption {
  id: string;
  name?: string;
  itemsPrivateMode?: boolean;
  tasksDir?: string;
}

export async function createTestTracker(
  overrides: Partial<TrackerConfig> = {},
  options: {
    now?: () => Date;
    schedulerEnabled?: boolean;
    workspaces?: TestWorkspaceOption[];
    /** Contents for the DSH workspace storage file (written before start). */
    dshWorkspacesStorage?: unknown;
  } = {},
): Promise<TestTracker> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tracker-test-'));
  const projectDir = overrides.projectDir ?? path.join(dir, 'project');
  const tasksDir = overrides.tasksDir ?? path.join(projectDir, 'tasks');
  const globalPrivate = overrides.itemsPrivateMode ?? false;
  await fs.mkdir(projectDir, { recursive: true });

  let workspaces: WorkspaceConfig[];
  if (overrides.workspaces && overrides.workspaces.length > 0) {
    workspaces = overrides.workspaces;
  } else if (options.workspaces && options.workspaces.length > 0) {
    workspaces = options.workspaces.map((w) => {
      const wsProjectDir = path.join(dir, 'projects', w.id);
      return {
        id: w.id,
        name: w.name ?? w.id,
        projectDir: wsProjectDir,
        tasksDir: w.tasksDir ?? path.join(wsProjectDir, 'tasks'),
        itemsPrivateMode: w.itemsPrivateMode ?? globalPrivate,
      };
    });
  } else {
    workspaces = [
      {
        id: 'default',
        name: path.basename(projectDir) || 'project',
        projectDir,
        tasksDir,
        itemsPrivateMode: globalPrivate,
      },
    ];
  }
  for (const workspace of workspaces) {
    await fs.mkdir(workspace.projectDir, { recursive: true });
  }
  const primary = workspaces[0];
  const dshWorkspacesFile = overrides.dshWorkspacesFile ?? path.join(dir, 'dsh-workspaces.json');
  if (options.dshWorkspacesStorage !== undefined) {
    await fs.writeFile(dshWorkspacesFile, JSON.stringify(options.dshWorkspacesStorage, null, 2));
  }

  const config: TrackerConfig = {
    workspaces,
    defaultWorkspace: overrides.defaultWorkspace ?? primary.id,
    stateFile: overrides.stateFile ?? path.join(dir, '.task-tracker-state.json'),
    dshWorkspacesFile,
    projectDir: primary.projectDir,
    tasksDir: primary.tasksDir,
    itemsPrivateMode: primary.itemsPrivateMode,
    host: '127.0.0.1',
    port: 0,
    agentToken: null,
    snapshotMaxAgeHours: 30,
    similarityThreshold: 0.6,
    maxAttachmentBytes: 10 * 1024 * 1024,
    allowedOrigins: [],
    logLevel: 'error',
    webDistDir: path.join(dir, 'web-dist'),
    configPath: path.join(dir, 'tracker.config.json'),
    ...overrides,
  };
  // keep legacy mirrors consistent with the (possibly overridden) default workspace
  const defaultWs = workspaces.find((w) => w.id === config.defaultWorkspace) ?? primary;
  config.projectDir = defaultWs.projectDir;
  config.tasksDir = defaultWs.tasksDir;
  config.itemsPrivateMode = defaultWs.itemsPrivateMode;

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
    projectDir: defaultWs.projectDir,
    tasksDir: defaultWs.tasksDir,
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
