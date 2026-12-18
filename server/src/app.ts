import type { Hono } from 'hono';
import type { TrackerConfig } from './config.js';
import { createLogger, type Logger } from './logger.js';
import { EventBus } from './events.js';
import { TaskStore } from './storage/store.js';
import { ToolsRegistry } from './storage/tools-registry.js';
import { TrackerService } from './core/service.js';
import { RecurringScheduler } from './storage/recurring.js';
import { createHttpApp } from './api/http.js';

export interface TrackerApp {
  config: TrackerConfig;
  logger: Logger;
  app: Hono;
  store: TaskStore;
  toolsRegistry: ToolsRegistry;
  service: TrackerService;
  scheduler: RecurringScheduler;
  bus: EventBus;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface CreateTrackerAppOptions {
  config: TrackerConfig;
  logger?: Logger;
  now?: () => Date;
  schedulerIntervalMs?: number;
  /** Set false in tests that do not exercise the scheduler. */
  schedulerEnabled?: boolean;
}

/** Wire the store, tools registry, service, scheduler, HTTP API and SSE together. */
export function createTrackerApp(options: CreateTrackerAppOptions): TrackerApp {
  const { config } = options;
  const logger = options.logger ?? createLogger(config.logLevel);
  const now = options.now ?? (() => new Date());
  const bus = new EventBus();
  const store = new TaskStore({
    tasksDir: config.tasksDir,
    itemsPrivateMode: config.itemsPrivateMode,
    logger,
    now,
  });
  const toolsRegistry = new ToolsRegistry({
    tasksDir: config.tasksDir,
    projectDir: config.projectDir,
    maxAgeHours: config.snapshotMaxAgeHours,
    logger,
    now,
  });
  const service = new TrackerService({
    store,
    toolsRegistry,
    projectDir: config.projectDir,
    tasksDir: config.tasksDir,
    similarityThreshold: config.similarityThreshold,
    maxAttachmentBytes: config.maxAttachmentBytes,
    logger,
    now,
  });
  const scheduler = new RecurringScheduler({
    store,
    tasksDir: config.tasksDir,
    snapshotPathDisplay: toolsRegistry.getSnapshotPathDisplay(),
    logger,
    now,
    intervalMs: options.schedulerIntervalMs,
  });

  store.onEvent((event) => {
    if (event.type === 'task.deleted') {
      bus.publish('task.deleted', { id: event.id });
    } else if (event.type === 'invalid.changed') {
      bus.publish('task.updated', { invalid: true });
    } else {
      bus.publish(event.type, { task: service.buildTaskView(event.task) });
    }
  });
  toolsRegistry.onEvent((kind) => {
    bus.publish('snapshot.updated', { kind, overview: toolsRegistry.getOverview() });
  });

  const app = createHttpApp({
    service,
    bus,
    scheduler,
    logger,
    agentToken: config.agentToken,
    allowedOrigins: config.allowedOrigins,
    webDistDir: config.webDistDir,
    tasksDir: config.tasksDir,
  });

  let started = false;

  return {
    config,
    logger,
    app,
    store,
    toolsRegistry,
    service,
    scheduler,
    bus,
    async start(): Promise<void> {
      if (started) return;
      started = true;
      await store.init();
      await toolsRegistry.init();
      await store.startWatching();
      await toolsRegistry.startWatching();
      if (options.schedulerEnabled !== false) await scheduler.start();
    },
    async stop(): Promise<void> {
      scheduler.stop();
      await store.stopWatching();
      await toolsRegistry.stopWatching();
    },
  };
}
