import type { Hono } from 'hono';
import type { TrackerConfig } from './config.js';
import { createLogger, type Logger } from './logger.js';
import { WorkspaceManager } from './workspaces.js';
import { createHttpApp } from './api/http.js';
import type { WorkspaceRuntime } from './workspace.js';

export interface TrackerApp {
  config: TrackerConfig;
  logger: Logger;
  app: Hono;
  workspaces: WorkspaceManager;
  /** Default workspace accessors, kept for callers of the single-workspace API (tests, scripts). */
  readonly store: WorkspaceRuntime['store'];
  readonly service: WorkspaceRuntime['service'];
  readonly bus: WorkspaceRuntime['bus'];
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface CreateTrackerAppOptions {
  config: TrackerConfig;
  logger?: Logger;
  now?: () => Date;
}

/** Wire the workspace manager (stores, services, event buses) with HTTP API, SSE and MCP. */
export function createTrackerApp(options: CreateTrackerAppOptions): TrackerApp {
  const { config } = options;
  const logger = options.logger ?? createLogger(config.logLevel);
  const now = options.now ?? (() => new Date());
  const manager = new WorkspaceManager({
    config,
    logger,
    now,
  });
  const app = createHttpApp({
    workspaces: manager,
    logger,
    agentToken: config.agentToken,
    allowedOrigins: config.allowedOrigins,
    webDistDir: config.webDistDir,
  });
  const defaultRuntime = (): WorkspaceRuntime => manager.getDefaultRuntime();

  return {
    config,
    logger,
    app,
    workspaces: manager,
    get store() {
      return defaultRuntime().store;
    },
    get service() {
      return defaultRuntime().service;
    },
    get bus() {
      return defaultRuntime().bus;
    },
    async start(): Promise<void> {
      await manager.init();
    },
    async stop(): Promise<void> {
      await manager.stop();
    },
  };
}
