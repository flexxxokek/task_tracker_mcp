import type { TrackerConfig, WorkspaceConfig } from './config.js';
import type { Logger } from './logger.js';
import { EventBus } from './events.js';
import { TaskStore } from './storage/store.js';
import { TrackerService } from './core/service.js';

export interface WorkspaceRuntimeOptions {
  workspace: WorkspaceConfig;
  config: TrackerConfig;
  logger: Logger;
  now?: () => Date;
}

/** Everything one workspace needs: its own storage, service and event bus. */
export interface WorkspaceRuntime {
  workspace: WorkspaceConfig;
  bus: EventBus;
  store: TaskStore;
  service: TrackerService;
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
  const service = new TrackerService({
    store,
    projectDir: workspace.projectDir,
    tasksDir: workspace.tasksDir,
    similarityThreshold: config.similarityThreshold,
    maxAttachmentBytes: config.maxAttachmentBytes,
    logger,
    now,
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
  let started = false;

  return {
    workspace,
    bus,
    store,
    service,
    async start(): Promise<void> {
      if (started) return;
      started = true;
      await store.init();
      await store.startWatching();
    },
    async stop(): Promise<void> {
      await store.stopWatching();
    },
  };
}
