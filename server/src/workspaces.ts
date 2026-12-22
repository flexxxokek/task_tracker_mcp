import fs from 'node:fs';
import path from 'node:path';
import type { TrackerConfig, WorkspaceConfig } from './config.js';
import { TrackerError, validationError } from './errors.js';
import type { Logger } from './logger.js';
import { slugifyTitle } from './core/slug.js';
import { createWorkspaceRuntime, type WorkspaceRuntime } from './workspace.js';

export interface WorkspaceCounts {
  inbox: number;
  todo: number;
  in_progress: number;
  review: number;
  blocked: number;
  done: number;
  total: number;
  invalid: number;
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  projectDir: string;
  tasksDir: string;
  active: boolean;
  source: 'config' | 'state';
  last_used_at: string | null;
  counts: WorkspaceCounts;
}

export interface WorkspaceListData {
  workspaces: WorkspaceInfo[];
  active: string;
  default: string;
  lastWorkspace: string | null;
  recent: string[];
}

export interface ExtraWorkspace {
  id: string;
  name: string;
  projectDir: string;
  tasksDir: string;
  itemsPrivateMode?: boolean;
}

export interface DshWorkspaceSuggestion {
  title: string;
  path: string;
  registered: boolean;
  workspaceId?: string;
}

interface HistoryEntry {
  id: string;
  openedAt: string;
}

interface StateData {
  version: 1;
  active: string | null;
  lastWorkspace: string | null;
  history: HistoryEntry[];
  extraWorkspaces: ExtraWorkspace[];
}

export interface WorkspaceManagerOptions {
  config: TrackerConfig;
  logger: Logger;
  now?: () => Date;
  /** Overrides config.dshWorkspacesFile (tests). */
  dshWorkspacesFile?: string;
}

export interface AddWorkspaceInput {
  projectDir: string;
  name?: string;
  tasksDir?: string;
  itemsPrivateMode?: boolean;
}

const EMPTY_COUNTS: WorkspaceCounts = {
  inbox: 0,
  todo: 0,
  in_progress: 0,
  review: 0,
  blocked: 0,
  done: 0,
  total: 0,
  invalid: 0,
};

function emptyState(): StateData {
  return { version: 1, active: null, lastWorkspace: null, history: [], extraWorkspaces: [] };
}

/**
 * Registry of workspaces. Each workspace is an independent tracker (own
 * tasks/ dir, own service and event bus). The manager also remembers the
 * active workspace and the history of recently opened ones.
 */
export class WorkspaceManager {
  readonly config: TrackerConfig;
  private readonly logger: Logger;
  private readonly now: () => Date;
  private readonly dshWorkspacesFile: string;
  private readonly runtimes = new Map<string, WorkspaceRuntime>();
  private readonly sources = new Map<string, 'config' | 'state'>();
  private state: StateData = emptyState();
  private activeId: string;
  private lastWorkspaceId: string | null = null;
  private started = false;

  constructor(options: WorkspaceManagerOptions) {
    this.config = options.config;
    this.logger = options.logger;
    this.now = options.now ?? (() => new Date());
    this.dshWorkspacesFile = options.dshWorkspacesFile ?? options.config.dshWorkspacesFile;
    this.activeId = options.config.defaultWorkspace;
  }

  private configFilePath(): string {
    return this.config.stateFile;
  }

  private loadState(): void {
    const file = this.configFilePath();
    let raw: string;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch {
      this.state = emptyState();
      return;
    }
    try {
      const parsed = JSON.parse(raw) as Partial<StateData> | null;
      if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
      const history: HistoryEntry[] = Array.isArray(parsed.history)
        ? parsed.history
            .filter(
              (h): h is HistoryEntry =>
                Boolean(h) &&
                typeof h.id === 'string' &&
                typeof h.openedAt === 'string' &&
                !Number.isNaN(Date.parse(h.openedAt)),
            )
            .map((h) => ({ id: h.id, openedAt: h.openedAt }))
        : [];
      const extraWorkspaces: ExtraWorkspace[] = Array.isArray(parsed.extraWorkspaces)
        ? parsed.extraWorkspaces
            .filter(
              (w): w is ExtraWorkspace =>
                Boolean(w) &&
                typeof w.id === 'string' &&
                /^[a-z0-9][a-z0-9_-]*$/.test(w.id) &&
                typeof w.projectDir === 'string' &&
                w.projectDir.trim() !== '' &&
                typeof w.name === 'string',
            )
            .map((w) => ({
              id: w.id,
              name: w.name,
              projectDir: path.resolve(w.projectDir),
              tasksDir:
                typeof w.tasksDir === 'string' && w.tasksDir.trim() !== ''
                  ? path.resolve(w.tasksDir)
                  : path.join(path.resolve(w.projectDir), 'tasks'),
              ...(typeof w.itemsPrivateMode === 'boolean'
                ? { itemsPrivateMode: w.itemsPrivateMode }
                : {}),
            }))
        : [];
      this.state = {
        version: 1,
        active: typeof parsed.active === 'string' ? parsed.active : null,
        lastWorkspace: typeof parsed.lastWorkspace === 'string' ? parsed.lastWorkspace : null,
        history,
        extraWorkspaces,
      };
    } catch (error) {
      this.logger.warn(
        'не удалось разобрать файл состояния workspace, используется пустое состояние',
        {
          file,
          error: error instanceof Error ? error.message : String(error),
        },
      );
      this.state = emptyState();
    }
  }

  private saveState(): void {
    const file = this.configFilePath();
    const data: StateData = {
      version: 1,
      active: this.activeId,
      lastWorkspace: this.lastWorkspaceId,
      history: this.state.history.slice(0, 20),
      extraWorkspaces: this.state.extraWorkspaces,
    };
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
      fs.renameSync(tmp, file);
    } catch (error) {
      this.logger.warn('не удалось сохранить состояние workspace', {
        file,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private runtimeOptions(workspace: WorkspaceConfig): Parameters<typeof createWorkspaceRuntime>[0] {
    return {
      workspace,
      config: this.config,
      logger: this.logger,
      now: this.now,
    };
  }

  async init(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.loadState();

    // configured workspaces first
    for (const workspace of this.config.workspaces) {
      const runtime = createWorkspaceRuntime(this.runtimeOptions(workspace));
      await runtime.start();
      this.runtimes.set(workspace.id, runtime);
      this.sources.set(workspace.id, 'config');
    }

    // workspaces added from the UI (persisted in the state file)
    const validExtras: ExtraWorkspace[] = [];
    for (const extra of this.state.extraWorkspaces) {
      if (this.runtimes.has(extra.id)) continue;
      let stat: fs.Stats;
      try {
        stat = fs.statSync(extra.projectDir);
      } catch {
        this.logger.warn('workspace из состояния пропущен: папка не найдена', {
          id: extra.id,
          projectDir: extra.projectDir,
        });
        continue;
      }
      if (!stat.isDirectory()) continue;
      const workspace: WorkspaceConfig = {
        id: extra.id,
        name: extra.name,
        projectDir: extra.projectDir,
        tasksDir: extra.tasksDir,
        itemsPrivateMode: extra.itemsPrivateMode ?? this.config.itemsPrivateMode,
      };
      try {
        const runtime = createWorkspaceRuntime(this.runtimeOptions(workspace));
        await runtime.start();
        this.runtimes.set(extra.id, runtime);
        this.sources.set(extra.id, 'state');
        validExtras.push({
          ...extra,
          tasksDir: extra.tasksDir,
          ...(extra.itemsPrivateMode !== undefined
            ? { itemsPrivateMode: extra.itemsPrivateMode }
            : {}),
        });
      } catch (error) {
        this.logger.warn('не удалось открыть workspace из состояния', {
          id: extra.id,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    this.state.extraWorkspaces = validExtras;

    this.activeId = this.runtimes.has(this.state.active ?? '')
      ? (this.state.active as string)
      : this.config.defaultWorkspace;
    this.lastWorkspaceId = this.runtimes.has(this.state.lastWorkspace ?? '')
      ? this.state.lastWorkspace
      : null;
    this.state.history = this.state.history.filter((h) => this.runtimes.has(h.id));
    this.saveState();
    this.logger.info('workspaces загружены', {
      count: this.runtimes.size,
      active: this.activeId,
      lastWorkspace: this.lastWorkspaceId,
    });
  }

  async stop(): Promise<void> {
    const runtimes = [...this.runtimes.values()];
    this.runtimes.clear();
    this.sources.clear();
    await Promise.all(
      runtimes.map((runtime) =>
        runtime.stop().catch((error: unknown) => {
          this.logger.warn('ошибка остановки workspace', {
            id: runtime.workspace.id,
            error: error instanceof Error ? error.message : String(error),
          });
        }),
      ),
    );
  }

  /** Remove legacy manual-move `status` entries from the journals of every workspace. */
  async cleanupLegacyJournal(): Promise<
    Array<{ workspace: string; removed: number; tasksChanged: number; error?: string }>
  > {
    const results: Array<{
      workspace: string;
      removed: number;
      tasksChanged: number;
      error?: string;
    }> = [];
    for (const runtime of this.runtimes.values()) {
      try {
        const result = await runtime.service.cleanupLegacyJournalHuman();
        results.push({ workspace: runtime.workspace.id, ...result });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn('не удалось очистить журнал workspace', {
          id: runtime.workspace.id,
          error: message,
        });
        results.push({
          workspace: runtime.workspace.id,
          removed: 0,
          tasksChanged: 0,
          error: message,
        });
      }
    }
    return results;
  }

  getActiveId(): string {
    return this.activeId;
  }

  getDefaultRuntime(): WorkspaceRuntime {
    const runtime =
      this.runtimes.get(this.config.defaultWorkspace) ?? [...this.runtimes.values()][0];
    if (!runtime) throw new TrackerError('NOT_FOUND', 'Workspace не настроены', 503);
    return runtime;
  }

  getActiveRuntime(): WorkspaceRuntime {
    const runtime = this.runtimes.get(this.activeId) ?? this.getDefaultRuntime();
    return runtime;
  }

  getRuntime(id: string): WorkspaceRuntime {
    const runtime = this.runtimes.get(id);
    if (!runtime) {
      throw new TrackerError(
        'NOT_FOUND',
        `Workspace «${id}» не найден. Доступные: ${[...this.runtimes.keys()].join(', ')}.`,
        404,
      );
    }
    return runtime;
  }

  /**
   * Resolve a workspace for the agent: explicit id/name (case-insensitive)
   * wins, otherwise the active workspace chosen by the human in the UI.
   */
  resolveForAgent(ref?: string | null): WorkspaceRuntime {
    if (ref === undefined || ref === null || ref === '') return this.getActiveRuntime();
    const exact = this.runtimes.get(ref);
    if (exact) return exact;
    const lower = ref.trim().toLowerCase();
    for (const runtime of this.runtimes.values()) {
      if (runtime.workspace.name.toLowerCase() === lower) return runtime;
      if (runtime.workspace.id.toLowerCase() === lower) return runtime;
    }
    throw new TrackerError(
      'NOT_FOUND',
      `Workspace «${ref}» не найден. Доступные: ${this.describeWorkspaces()}.`,
      404,
    );
  }

  private describeWorkspaces(): string {
    return [...this.runtimes.values()]
      .map((r) => `${r.workspace.id} (${r.workspace.name})`)
      .join(', ');
  }

  /** The active workspace plus the recency history (most recent first). */
  private recentIds(): string[] {
    return [...this.state.history]
      .filter((h) => this.runtimes.has(h.id))
      .sort((a, b) => Date.parse(b.openedAt) - Date.parse(a.openedAt))
      .map((h) => h.id);
  }

  private async countsFor(runtime: WorkspaceRuntime): Promise<WorkspaceCounts> {
    return runtime.store.runExclusive(async () => {
      await runtime.store.refreshUnlocked();
      const counts: WorkspaceCounts = { ...EMPTY_COUNTS };
      for (const task of runtime.store.listUnlocked()) {
        counts[task.frontmatter.status] += 1;
        counts.total += 1;
      }
      counts.invalid = runtime.store.listInvalidUnlocked().length;
      return counts;
    });
  }

  private async infoFor(
    runtime: WorkspaceRuntime,
    counts?: WorkspaceCounts,
  ): Promise<WorkspaceInfo> {
    const source = this.sources.get(runtime.workspace.id) ?? 'config';
    const lastUsed =
      this.state.history.find((h) => h.id === runtime.workspace.id)?.openedAt ?? null;
    return {
      id: runtime.workspace.id,
      name: runtime.workspace.name,
      projectDir: runtime.workspace.projectDir,
      tasksDir: runtime.workspace.tasksDir,
      active: runtime.workspace.id === this.activeId,
      source,
      last_used_at: lastUsed,
      counts: counts ?? (await this.countsFor(runtime)),
    };
  }

  async listWorkspaces(): Promise<WorkspaceListData> {
    const workspaces: WorkspaceInfo[] = [];
    for (const runtime of this.runtimes.values()) {
      workspaces.push(await this.infoFor(runtime));
    }
    return {
      workspaces,
      active: this.activeId,
      default: this.config.defaultWorkspace,
      lastWorkspace: this.lastWorkspaceId,
      recent: this.recentIds(),
    };
  }

  async openWorkspace(id: string): Promise<WorkspaceListData> {
    const runtime = this.getRuntime(id);
    this.activeId = runtime.workspace.id;
    this.lastWorkspaceId = runtime.workspace.id;
    const openedAt = this.now().toISOString();
    this.state.history = [
      { id: runtime.workspace.id, openedAt },
      ...this.state.history.filter((h) => h.id !== runtime.workspace.id),
    ].slice(0, 20);
    this.saveState();
    return this.listWorkspaces();
  }

  async addWorkspace(input: AddWorkspaceInput): Promise<{
    created: boolean;
    workspace: WorkspaceInfo;
    data: WorkspaceListData;
  }> {
    if (typeof input.projectDir !== 'string' || input.projectDir.trim() === '') {
      throw validationError('Укажите путь к папке проекта (projectDir)');
    }
    const projectDir = path.resolve(input.projectDir.trim());
    let stat: fs.Stats;
    try {
      stat = fs.statSync(projectDir);
    } catch {
      throw validationError(`Папка не найдена: ${projectDir}`);
    }
    if (!stat.isDirectory()) throw validationError(`Путь не является папкой: ${projectDir}`);

    const existing = [...this.runtimes.values()].find(
      (runtime) => path.resolve(runtime.workspace.projectDir) === projectDir,
    );
    if (existing) {
      return {
        created: false,
        workspace: await this.infoFor(existing),
        data: await this.listWorkspaces(),
      };
    }

    const name =
      typeof input.name === 'string' && input.name.trim() !== ''
        ? input.name.trim()
        : path.basename(projectDir) || 'workspace';
    const baseId = slugifyTitle(name, 40) || 'workspace';
    let id = baseId;
    let n = 2;
    while (this.runtimes.has(id)) {
      id = `${baseId}-${n}`;
      n += 1;
    }
    const tasksDir =
      typeof input.tasksDir === 'string' && input.tasksDir.trim() !== ''
        ? path.resolve(input.tasksDir)
        : path.join(projectDir, 'tasks');
    const workspace: WorkspaceConfig = {
      id,
      name,
      projectDir,
      tasksDir,
      itemsPrivateMode: input.itemsPrivateMode ?? this.config.itemsPrivateMode,
    };
    const runtime = createWorkspaceRuntime(this.runtimeOptions(workspace));
    try {
      await runtime.start();
    } catch (error) {
      await runtime.stop().catch(() => {});
      throw new TrackerError(
        'INTERNAL_ERROR',
        `Не удалось открыть workspace в ${projectDir}: ${error instanceof Error ? error.message : String(error)}`,
        500,
      );
    }
    this.runtimes.set(id, runtime);
    this.sources.set(id, 'state');
    this.state.extraWorkspaces.push({
      id,
      name,
      projectDir,
      tasksDir,
      ...(input.itemsPrivateMode !== undefined ? { itemsPrivateMode: input.itemsPrivateMode } : {}),
    });
    this.saveState();
    this.logger.info('добавлен workspace', { id, name, projectDir });
    return {
      created: true,
      workspace: await this.infoFor(runtime),
      data: await this.listWorkspaces(),
    };
  }

  async removeWorkspace(id: string): Promise<WorkspaceListData> {
    const runtime = this.getRuntime(id);
    if (this.sources.get(id) === 'config') {
      throw new TrackerError(
        'FORBIDDEN',
        'Workspace из tracker.config.json нельзя удалить из интерфейса — отредактируйте конфигурацию.',
        403,
      );
    }
    await runtime.stop();
    this.runtimes.delete(id);
    this.sources.delete(id);
    this.state.extraWorkspaces = this.state.extraWorkspaces.filter((w) => w.id !== id);
    this.state.history = this.state.history.filter((h) => h.id !== id);
    if (this.lastWorkspaceId === id) {
      this.lastWorkspaceId = this.recentIds()[0] ?? null;
    }
    if (this.activeId === id) {
      this.activeId = this.config.defaultWorkspace;
    }
    this.saveState();
    this.logger.info('workspace убран из списка', { id });
    return this.listWorkspaces();
  }

  /** DeepSeek Harness workspaces for the "add workspace" suggestions (read-only, no auto-import). */
  getDshWorkspaceSuggestions(): DshWorkspaceSuggestion[] {
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(this.dshWorkspacesFile, 'utf8'));
    } catch {
      return [];
    }
    try {
      const tables = (parsed as { tables?: { workspaces?: Record<string, unknown> } } | null)
        ?.tables?.workspaces;
      if (!tables || typeof tables !== 'object') return [];
      const registered = new Map<string, string>();
      for (const runtime of this.runtimes.values()) {
        registered.set(path.resolve(runtime.workspace.projectDir), runtime.workspace.id);
      }
      const seen = new Set<string>();
      const result: DshWorkspaceSuggestion[] = [];
      for (const value of Object.values(tables)) {
        if (!value || typeof value !== 'object') continue;
        const record = value as { path?: unknown; title?: unknown };
        if (typeof record.path !== 'string' || record.path.trim() === '') continue;
        const workspacePath = path.resolve(record.path);
        if (seen.has(workspacePath)) continue;
        seen.add(workspacePath);
        try {
          if (!fs.statSync(workspacePath).isDirectory()) continue;
        } catch {
          continue;
        }
        const workspaceId = registered.get(workspacePath);
        result.push({
          title:
            typeof record.title === 'string' && record.title.trim() !== ''
              ? record.title.trim()
              : path.basename(workspacePath),
          path: workspacePath,
          registered: workspaceId !== undefined,
          ...(workspaceId ? { workspaceId } : {}),
        });
      }
      return result.sort((a, b) => a.title.localeCompare(b.title));
    } catch {
      return [];
    }
  }
}
