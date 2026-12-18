import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import chokidar, { type FSWatcher } from 'chokidar';
import YAML from 'yaml';
import {
  toolsConfigSchema,
  toolsSnapshotSchema,
  type ToolsConfig,
  type ToolsSnapshot,
} from '@task-tracker/shared';
import { formatZodError } from '../core/frontmatter.js';
import { TrackerError } from '../errors.js';
import type { Logger } from '../logger.js';

export interface ToolsOverview {
  snapshot: ToolsSnapshot | null;
  snapshot_errors: string[];
  snapshot_present: boolean;
  snapshot_stale: boolean;
  snapshot_age_hours: number | null;
  snapshot_path: string;
  max_age_hours: number;
  config: ToolsConfig;
  config_errors: string[];
}

export interface SnapshotValidation {
  valid: boolean;
  errors: string[];
  snapshot?: ToolsSnapshot;
}

export interface ToolsRegistryOptions {
  tasksDir: string;
  projectDir: string;
  maxAgeHours: number;
  logger: Logger;
  now?: () => Date;
}

const EMPTY_CONFIG: ToolsConfig = { tools: {}, tag_rules: {} };

async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, content, 'utf8');
  try {
    await fsp.rename(tmp, filePath);
  } catch (error) {
    await fsp.rm(tmp, { force: true });
    throw error;
  }
}

/**
 * Registry for the agent-written tools snapshot and the human-owned tools
 * config. Invalid snapshots never replace the last valid one.
 */
export class ToolsRegistry {
  readonly snapshotPath: string;
  readonly configPath: string;
  readonly maxAgeHours: number;
  private readonly projectDir: string;
  private readonly logger: Logger;
  private readonly now: () => Date;
  private lastValidSnapshot: ToolsSnapshot | null = null;
  private currentValidSnapshot: ToolsSnapshot | null = null;
  private snapshotPresent = false;
  private snapshotErrors: string[] = [];
  private config: ToolsConfig = EMPTY_CONFIG;
  private configErrors: string[] = [];
  private lastEmitted = '';
  private lastConfigEmitted = '';
  private watcher: FSWatcher | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly listeners = new Set<(event: 'snapshot' | 'config') => void>();

  constructor(options: ToolsRegistryOptions) {
    this.snapshotPath = path.join(options.tasksDir, 'tools-snapshot.json');
    this.configPath = path.join(options.tasksDir, 'tools-config.yaml');
    this.maxAgeHours = options.maxAgeHours;
    this.projectDir = options.projectDir;
    this.logger = options.logger;
    this.now = options.now ?? (() => new Date());
  }

  async init(): Promise<void> {
    await fsp.mkdir(path.dirname(this.snapshotPath), { recursive: true });
    await this.reloadSnapshot();
    await this.reloadConfig();
    this.lastEmitted = this.snapshotSignature();
    this.lastConfigEmitted = this.configSignature();
  }

  onEvent(listener: (event: 'snapshot' | 'config') => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: 'snapshot' | 'config'): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.logger.error('tools listener failed', { error: String(error) });
      }
    }
  }

  async startWatching(): Promise<void> {
    const dir = path.dirname(this.snapshotPath);
    await fsp.mkdir(dir, { recursive: true });
    this.watcher = chokidar.watch(dir, {
      ignoreInitial: true,
      depth: 0,
      awaitWriteFinish: { stabilityThreshold: 60, pollInterval: 20 },
    });
    const schedule = (): void => {
      if (this.timer) return;
      this.timer = setTimeout(() => {
        this.timer = null;
        void (async () => {
          await this.reloadSnapshot();
          await this.reloadConfig();
        })();
      }, 40);
    };
    const onEvent = (filePath: string): void => {
      const base = path.basename(filePath);
      if (base === path.basename(this.snapshotPath) || base === path.basename(this.configPath)) {
        schedule();
      }
    };
    this.watcher.on('add', onEvent);
    this.watcher.on('change', onEvent);
    this.watcher.on('unlink', onEvent);
    this.watcher.on('error', (error) =>
      this.logger.warn('tools watcher error', { error: String(error) }),
    );
    await new Promise<void>((resolve) => {
      this.watcher?.once('ready', () => resolve());
    });
  }

  async stopWatching(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
  }

  private snapshotSignature(): string {
    return JSON.stringify({
      snapshot: this.effectiveSnapshot(),
      errors: this.snapshotErrors,
      present: this.snapshotPresent,
    });
  }

  private configSignature(): string {
    return JSON.stringify({ config: this.config, errors: this.configErrors });
  }

  private effectiveSnapshot(): ToolsSnapshot | null {
    if (!this.snapshotPresent) return null;
    return this.currentValidSnapshot ?? this.lastValidSnapshot;
  }

  async reloadSnapshot(): Promise<void> {
    let raw: string;
    try {
      raw = await fsp.readFile(this.snapshotPath, 'utf8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        this.snapshotPresent = false;
        this.currentValidSnapshot = null;
        this.snapshotErrors = [];
      } else {
        this.snapshotErrors = [`Не удалось прочитать файл снимка: ${String(error)}`];
      }
      this.afterSnapshotReload();
      return;
    }
    this.snapshotPresent = true;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch (error) {
      this.currentValidSnapshot = null;
      this.snapshotErrors = [
        `Некорректный JSON: ${error instanceof Error ? error.message : String(error)}`,
      ];
      this.afterSnapshotReload();
      return;
    }
    const parsed = toolsSnapshotSchema.safeParse(json);
    if (!parsed.success) {
      this.currentValidSnapshot = null;
      this.snapshotErrors = formatZodError(parsed.error);
      this.afterSnapshotReload();
      return;
    }
    this.currentValidSnapshot = parsed.data;
    this.lastValidSnapshot = parsed.data;
    this.snapshotErrors = [];
    this.afterSnapshotReload();
  }

  private afterSnapshotReload(): void {
    const signature = this.snapshotSignature();
    if (signature !== this.lastEmitted) {
      this.lastEmitted = signature;
      this.emit('snapshot');
    }
  }

  async reloadConfig(): Promise<void> {
    let raw: string;
    try {
      raw = await fsp.readFile(this.configPath, 'utf8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        this.config = EMPTY_CONFIG;
        this.configErrors = [];
      } else {
        this.configErrors = [`Не удалось прочитать tools-config.yaml: ${String(error)}`];
      }
      this.afterConfigReload();
      return;
    }
    let json: unknown;
    try {
      json = YAML.parse(raw) ?? {};
    } catch (error) {
      this.configErrors = [
        `Некорректный YAML: ${error instanceof Error ? error.message : String(error)}`,
      ];
      this.afterConfigReload();
      return;
    }
    const parsed = toolsConfigSchema.safeParse(json);
    if (!parsed.success) {
      this.configErrors = formatZodError(parsed.error);
      this.afterConfigReload();
      return;
    }
    this.config = parsed.data;
    this.configErrors = [];
    this.afterConfigReload();
  }

  private afterConfigReload(): void {
    const signature = this.configSignature();
    if (signature !== this.lastConfigEmitted) {
      this.lastConfigEmitted = signature;
      this.emit('config');
    }
  }

  getConfig(): ToolsConfig {
    return this.config;
  }

  getSnapshot(): ToolsSnapshot | null {
    return this.effectiveSnapshot();
  }

  getSnapshotErrors(): string[] {
    return [...this.snapshotErrors];
  }

  getSnapshotPathDisplay(): string {
    const rel = path.relative(this.projectDir, this.snapshotPath);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
      return rel.split(path.sep).join('/');
    }
    return this.snapshotPath.split(path.sep).join('/');
  }

  getOverview(): ToolsOverview {
    const snapshot = this.effectiveSnapshot();
    let ageHours: number | null = null;
    let stale = false;
    if (snapshot) {
      ageHours = (this.now().getTime() - Date.parse(snapshot.generated_at)) / 3_600_000;
      stale = ageHours > this.maxAgeHours;
    }
    return {
      snapshot,
      snapshot_errors: [...this.snapshotErrors],
      snapshot_present: this.snapshotPresent,
      snapshot_stale: stale,
      snapshot_age_hours: ageHours,
      snapshot_path: this.getSnapshotPathDisplay(),
      max_age_hours: this.maxAgeHours,
      config: this.config,
      config_errors: [...this.configErrors],
    };
  }

  /** Validate the file currently on disk (fresh read), for `validate_tools_snapshot`. */
  async validateCurrentSnapshot(): Promise<SnapshotValidation> {
    let raw: string;
    try {
      raw = await fsp.readFile(this.snapshotPath, 'utf8');
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        return {
          valid: false,
          errors: [`Файл снимка не найден: ${this.getSnapshotPathDisplay()}`],
        };
      }
      return { valid: false, errors: [`Не удалось прочитать файл: ${String(error)}`] };
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch (error) {
      return {
        valid: false,
        errors: [`Некорректный JSON: ${error instanceof Error ? error.message : String(error)}`],
      };
    }
    const parsed = toolsSnapshotSchema.safeParse(json);
    if (!parsed.success) return { valid: false, errors: formatZodError(parsed.error) };
    return { valid: true, errors: [], snapshot: parsed.data };
  }

  /** Save human-owned tools config (writes tools-config.yaml only from the UI). */
  async saveConfig(input: unknown): Promise<ToolsConfig> {
    const parsed = toolsConfigSchema.safeParse(input);
    if (!parsed.success) {
      throw new TrackerError(
        'VALIDATION_ERROR',
        `Некорректная конфигурация инструментов: ${formatZodError(parsed.error).join('; ')}`,
        400,
      );
    }
    const yaml = YAML.stringify(parsed.data, { lineWidth: 0 });
    await fsp.mkdir(path.dirname(this.configPath), { recursive: true });
    await writeFileAtomic(this.configPath, yaml);
    this.config = parsed.data;
    this.configErrors = [];
    this.afterConfigReload();
    return this.config;
  }

  /** Reload both files now (used by tests and manual refresh endpoints). */
  async refresh(): Promise<void> {
    await this.reloadSnapshot();
    await this.reloadConfig();
  }
}

export function ensureToolsDirSync(tasksDir: string): void {
  fs.mkdirSync(tasksDir, { recursive: true });
}
