import type { TrackerConfig, WorkspaceConfig } from './config.js';
import type { Logger } from './logger.js';
import { EventBus } from './events.js';
import { TaskStore } from './storage/store.js';
import { ToolsRegistry } from './storage/tools-registry.js';
import { TrackerService } from './core/service.js';
import { RecurringScheduler } from './storage/recurring.js';

export interface WorkspaceRuntimeOptions {
  workspace: WorkspaceConfig;
  config: TrackerConfig;
  logger: Logger;
  now?: () => Date;
  schedulerEnabled?: boolean;
  schedulerIntervalMs?: number;
}

/** Everything one workspace needs: its own storage, tools registry, service, scheduler and event bus. */
export interface WorkspaceRuntime {
  workspace: WorkspaceConfig;
  bus: EventBus;
  store: TaskStore;
  toolsRegistry: ToolsRegistry;
  service: TrackerService;
  scheduler: RecurringScheduler;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createWorkspaceRuntime(options: WorkspaceRuntimeOptions): WorkspaceRuntime {
  const { workspace, config, logger } = options;
  const now = options.now ?? (() => new Date());
  const bus = new EventBus();
  const store = new TaskStore({
    tasksDir: workspace.tasksDir,
    itemsPrivateMode: workspace.itemsPrivateMode,
    logger,
    now,
  });
  const toolsRegistry = new ToolsRegistry({
    tasksDir: workspace.tasksDir,
    projectDir: workspace.projectDir,
    maxAgeHours: config.snapshotMaxAgeHours,
    logger,
    now,
  });
  const service = new TrackerService({
    store,
    toolsRegistry,
    projectDir: workspace.projectDir,
    tasksDir: workspace.tasksDir,
    similarityThreshold: config.similarityThreshold,
    maxAttachmentBytes: config.maxAttachmentBytes,
    logger,
    now,
  });
  const scheduler = new RecurringScheduler({
    store,
    tasksDir: workspace.tasksDir,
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

  let started = false;

  return {
    workspace,
    bus,
    store,
    toolsRegistry,
    service,
    scheduler,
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
