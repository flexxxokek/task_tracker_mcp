import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import chokidar, { type FSWatcher } from 'chokidar';
import type {
  Actor,
  Criterion,
  JournalEntry,
  Priority,
  Status,
  TaskFrontmatter,
  ToolHintsRaw,
} from '@task-tracker/shared';
import { TrackerError, taskNotFound } from '../errors.js';
import { Mutex } from './mutex.js';
import { parseTaskFile, serializeTaskFile, TaskFileParseError } from '../core/frontmatter.js';
import { taskFileName } from '../core/slug.js';
import type { Logger } from '../logger.js';

export type Folder = 'items' | 'items-private';

export interface TaskData {
  frontmatter: TaskFrontmatter;
  description: string;
  criteria: Criterion[];
  journal: JournalEntry[];
}

export interface StoredTask extends TaskData {
  fileName: string;
  folder: Folder;
  filePath: string;
  hash: string;
}

export interface InvalidFile {
  fileName: string;
  folder: Folder;
  error: string;
}

export type StoreEvent =
  | { type: 'task.created'; task: StoredTask }
  | { type: 'task.updated'; task: StoredTask }
  | { type: 'task.deleted'; id: number }
  | { type: 'invalid.changed' };

interface CacheEntry {
  hash: string;
  parsed: TaskData | null;
  error: string | null;
}

export interface NewTaskInput {
  title: string;
  description: string;
  criteria: Criterion[];
  priority: Priority;
  tags: string[];
  status: Status;
  ai_allowed: boolean;
  created_by: Actor;
  godot_refs: string[];
  tool_hints: ToolHintsRaw;
  tool_hint_note: string;
  recurring_key: string | null;
  journal?: JournalEntry[];
  order?: number;
  now?: string;
}

export interface StoreOptions {
  tasksDir: string;
  itemsPrivateMode: boolean;
  logger: Logger;
  now?: () => Date;
}

const FOLDERS: Folder[] = ['items', 'items-private'];

function signature(task: TaskData): string {
  return JSON.stringify({
    fm: task.frontmatter,
    description: task.description,
    criteria: task.criteria,
    journal: task.journal,
  });
}

function sha256(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fsp.writeFile(tmp, content, 'utf8');
  try {
    await fsp.rename(tmp, filePath);
  } catch (error) {
    await fsp.rm(tmp, { force: true });
    throw error;
  }
}

/**
 * Markdown task storage. All access goes through the single mutex; the
 * in-memory cache is rebuilt from disk and diffed to emit change events.
 */
export class TaskStore {
  readonly tasksDir: string;
  readonly itemsDir: string;
  readonly privateDir: string;
  readonly itemsPrivateMode: boolean;
  private readonly logger: Logger;
  private readonly now: () => Date;
  private readonly mutex = new Mutex();
  private readonly cache = new Map<string, CacheEntry>();
  private tasks = new Map<number, StoredTask>();
  private invalid: InvalidFile[] = [];
  private listeners = new Set<(event: StoreEvent) => void>();
  private watcher: FSWatcher | null = null;
  private watchTimer: NodeJS.Timeout | null = null;

  constructor(options: StoreOptions) {
    this.tasksDir = options.tasksDir;
    this.itemsDir = path.join(options.tasksDir, 'items');
    this.privateDir = path.join(options.tasksDir, 'items-private');
    this.itemsPrivateMode = options.itemsPrivateMode;
    this.logger = options.logger;
    this.now = options.now ?? (() => new Date());
  }

  async init(): Promise<void> {
    await fsp.mkdir(this.itemsDir, { recursive: true });
    await fsp.mkdir(this.privateDir, { recursive: true });
    await fsp.mkdir(path.join(this.tasksDir, 'attachments'), { recursive: true });
    await this.runExclusive(async () => {
      await this.reloadInternal();
      await this.enforceFolderInvariant();
    });
  }

  onEvent(listener: (event: StoreEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: StoreEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (error) {
        this.logger.error('store listener failed', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  async startWatching(): Promise<void> {
    this.watcher = chokidar.watch([this.itemsDir, this.privateDir], {
      ignoreInitial: true,
      depth: 1,
      awaitWriteFinish: { stabilityThreshold: 60, pollInterval: 20 },
    });
    const schedule = (): void => {
      if (this.watchTimer) return;
      this.watchTimer = setTimeout(() => {
        this.watchTimer = null;
        this.runExclusive(() => this.reloadInternal()).catch((error: unknown) => {
          this.logger.error('store reload failed', {
            error: error instanceof Error ? error.message : String(error),
          });
        });
      }, 40);
    };
    this.watcher.on('all', schedule);
    this.watcher.on('error', (error) => {
      this.logger.warn('file watcher error', { error: String(error) });
    });
    await new Promise<void>((resolve) => {
      this.watcher?.once('ready', () => resolve());
    });
  }

  async stopWatching(): Promise<void> {
    if (this.watchTimer) {
      clearTimeout(this.watchTimer);
      this.watchTimer = null;
    }
    if (this.watcher) {
      await this.watcher.close();
      this.watcher = null;
    }
  }

  /** Run a callback holding the storage mutex. */
  runExclusive<T>(fn: () => T | Promise<T>): Promise<T> {
    return this.mutex.runExclusive(fn);
  }

  // ── unlocked API (call only inside runExclusive) ─────────────────────────

  /** Re-read changed files from disk and emit diff events. */
  async refreshUnlocked(): Promise<void> {
    await this.reloadInternal();
  }

  listUnlocked(): StoredTask[] {
    return [...this.tasks.values()].sort((a, b) => a.frontmatter.id - b.frontmatter.id);
  }

  listInvalidUnlocked(): InvalidFile[] {
    return [...this.invalid];
  }

  getUnlocked(id: number): StoredTask | undefined {
    return this.tasks.get(id);
  }

  requireUnlocked(id: number): StoredTask {
    const task = this.tasks.get(id);
    if (!task) throw taskNotFound(id);
    return task;
  }

  private folderPath(folder: Folder): string {
    return folder === 'items' ? this.itemsDir : this.privateDir;
  }

  private targetFolder(aiAllowed: boolean): Folder {
    return this.itemsPrivateMode && !aiAllowed ? 'items-private' : 'items';
  }

  private nextId(): number {
    let max = 0;
    for (const entry of this.cache.values()) {
      if (entry.parsed) max = Math.max(max, entry.parsed.frontmatter.id);
    }
    for (const task of this.tasks.values()) {
      max = Math.max(max, task.frontmatter.id);
    }
    return max + 1;
  }

  private uniqueFileName(folder: Folder, fileName: string): string {
    const dir = this.folderPath(folder);
    if (!fs.existsSync(path.join(dir, fileName))) return fileName;
    const ext = path.extname(fileName);
    const stem = fileName.slice(0, fileName.length - ext.length);
    for (let i = 2; i < 10000; i += 1) {
      const candidate = `${stem}-${i}${ext}`;
      if (!fs.existsSync(path.join(dir, candidate))) return candidate;
    }
    return `${stem}-${Date.now()}${ext}`;
  }

  private nextOrder(status: Status): number {
    let max: number | null = null;
    for (const task of this.tasks.values()) {
      if (task.frontmatter.status !== status) continue;
      max = max === null ? task.frontmatter.order : Math.max(max, task.frontmatter.order);
    }
    return max === null ? 1000 : max + 1000;
  }

  async createUnlocked(input: NewTaskInput): Promise<StoredTask> {
    const id = this.nextId();
    const now = (input.now ? new Date(input.now) : this.now()).toISOString();
    const order = input.order ?? this.nextOrder(input.status);
    const frontmatter: TaskFrontmatter = {
      id,
      title: input.title,
      status: input.status,
      priority: input.priority,
      tags: input.tags,
      ai_allowed: input.ai_allowed,
      created_by: input.created_by,
      created_at: now,
      updated_at: now,
      order,
      godot_refs: input.godot_refs,
      tool_hints: input.tool_hints,
      tool_hint_note: input.tool_hint_note,
      recurring_key: input.recurring_key,
    };
    const folder = this.targetFolder(input.ai_allowed);
    const fileName = this.uniqueFileName(folder, taskFileName(id, input.title));
    const filePath = path.join(this.folderPath(folder), fileName);
    const body = {
      description: input.description,
      criteria: input.criteria,
      journal: input.journal ?? [],
    };
    const content = serializeTaskFile(frontmatter, body);
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    await writeFileAtomic(filePath, content);
    await this.reloadInternal();
    const stored = this.tasks.get(id);
    if (!stored) {
      throw new TrackerError('INTERNAL_ERROR', `Не удалось сохранить задачу ${id}`, 500);
    }
    this.logger.debug('task created', { id, fileName, folder });
    return stored;
  }

  async updateUnlocked(id: number, mutate: (task: StoredTask) => TaskData): Promise<StoredTask> {
    const existing = this.tasks.get(id);
    if (!existing) throw taskNotFound(id);
    const next = mutate(existing);
    if (next.frontmatter.id !== id) {
      throw new TrackerError('INTERNAL_ERROR', 'Нельзя изменить id задачи', 500);
    }
    const updated: TaskData = {
      frontmatter: {
        ...next.frontmatter,
        updated_at: this.now().toISOString(),
      },
      description: next.description,
      criteria: next.criteria,
      journal: next.journal,
    };
    const targetFolder = this.targetFolder(updated.frontmatter.ai_allowed);
    const fileName = existing.fileName;
    const targetPath = path.join(this.folderPath(targetFolder), fileName);
    const content = serializeTaskFile(updated.frontmatter, {
      description: updated.description,
      criteria: updated.criteria,
      journal: updated.journal,
    });
    if (targetPath !== existing.filePath && fs.existsSync(targetPath)) {
      throw new TrackerError(
        'CONFLICT',
        `Файл ${fileName} уже существует в папке ${targetFolder}`,
        409,
      );
    }
    await writeFileAtomic(targetPath, content);
    if (targetPath !== existing.filePath) {
      await fsp.rm(existing.filePath, { force: true });
    }
    await this.reloadInternal();
    const stored = this.tasks.get(id);
    if (!stored) {
      throw new TrackerError('INTERNAL_ERROR', `Не удалось обновить задачу ${id}`, 500);
    }
    return stored;
  }

  /** Allocate the next id under the mutex (used by the service for attachments). */
  async deleteUnlocked(id: number): Promise<StoredTask> {
    const existing = this.tasks.get(id);
    if (!existing) throw taskNotFound(id);
    await fsp.rm(existing.filePath, { force: true });
    await this.reloadInternal();
    return existing;
  }

  private async enforceFolderInvariant(): Promise<void> {
    const moves: Array<{ task: StoredTask; folder: Folder }> = [];
    for (const task of this.tasks.values()) {
      const desired = this.targetFolder(task.frontmatter.ai_allowed);
      if (desired !== task.folder) moves.push({ task, folder: desired });
    }
    for (const { task, folder } of moves) {
      const targetPath = path.join(this.folderPath(folder), task.fileName);
      if (fs.existsSync(targetPath)) {
        this.logger.warn('не удалось перенести файл задачи: цель уже существует', {
          id: task.frontmatter.id,
          fileName: task.fileName,
        });
        continue;
      }
      await fsp.rename(task.filePath, targetPath);
      this.logger.info('файл задачи перенесён', {
        id: task.frontmatter.id,
        from: task.folder,
        to: folder,
      });
    }
    if (moves.length > 0) await this.reloadInternal();
  }

  /** Move files that need to change folder after an ai_allowed toggle (single task). */
  private async reloadInternal(): Promise<void> {
    const presentFiles: Array<{ key: string; folder: Folder; fileName: string; filePath: string }> =
      [];
    for (const folder of FOLDERS) {
      const dir = this.folderPath(folder);
      let names: string[];
      try {
        names = await fsp.readdir(dir);
      } catch {
        continue;
      }
      for (const name of names) {
        if (!name.toLowerCase().endsWith('.md')) continue;
        if (name.startsWith('.')) continue;
        const filePath = path.join(dir, name);
        try {
          const stat = await fsp.stat(filePath);
          if (!stat.isFile()) continue;
        } catch {
          continue;
        }
        presentFiles.push({ key: `${folder}/${name}`, folder, fileName: name, filePath });
      }
    }

    const presentKeys = new Set(presentFiles.map((f) => f.key));
    for (const key of [...this.cache.keys()]) {
      if (!presentKeys.has(key)) this.cache.delete(key);
    }

    for (const file of presentFiles) {
      let raw: string;
      try {
        raw = await fsp.readFile(file.filePath, 'utf8');
      } catch {
        continue;
      }
      const hash = sha256(raw);
      const cached = this.cache.get(file.key);
      if (cached && cached.hash === hash) continue;
      try {
        const parsed = parseTaskFile(raw);
        this.cache.set(file.key, {
          hash,
          parsed: {
            frontmatter: parsed.frontmatter,
            description: parsed.description,
            criteria: parsed.criteria,
            journal: parsed.journal,
          },
          error: null,
        });
      } catch (error) {
        const message =
          error instanceof TaskFileParseError
            ? error.errors.join('; ')
            : error instanceof Error
              ? error.message
              : String(error);
        this.cache.set(file.key, { hash, parsed: null, error: message });
      }
    }

    // Build valid tasks and detect duplicated ids.
    const byId = new Map<
      number,
      Array<{ key: string; file: (typeof presentFiles)[number]; data: TaskData }>
    >();
    const invalid: InvalidFile[] = [];
    for (const file of presentFiles) {
      const entry = this.cache.get(file.key);
      if (!entry) continue;
      if (!entry.parsed) {
        invalid.push({
          fileName: file.fileName,
          folder: file.folder,
          error: entry.error ?? 'неизвестная ошибка',
        });
        continue;
      }
      const list = byId.get(entry.parsed.frontmatter.id) ?? [];
      list.push({ key: file.key, file, data: entry.parsed });
      byId.set(entry.parsed.frontmatter.id, list);
    }

    const newTasks = new Map<number, StoredTask>();
    for (const [id, entries] of byId) {
      if (entries.length > 1) {
        const files = entries.map((e) => e.file.fileName).join(', ');
        for (const e of entries) {
          invalid.push({
            fileName: e.file.fileName,
            folder: e.file.folder,
            error: `Дублируется id=${id} (файлы: ${files}). Исправьте id вручную — задача не выдаётся, пока конфликт не устранён.`,
          });
        }
        continue;
      }
      const entry = entries[0];
      const cacheEntry = this.cache.get(entry.key);
      newTasks.set(id, {
        frontmatter: entry.data.frontmatter,
        description: entry.data.description,
        criteria: entry.data.criteria,
        journal: entry.data.journal,
        fileName: entry.file.fileName,
        folder: entry.file.folder,
        filePath: entry.file.filePath,
        hash: cacheEntry?.hash ?? '',
      });
    }
    invalid.sort((a, b) => a.fileName.localeCompare(b.fileName));

    // Diff with previous state and emit events.
    const previous = this.tasks;
    const previousInvalid = JSON.stringify(this.invalid);
    this.tasks = newTasks;
    this.invalid = invalid;
    for (const [id, oldTask] of previous) {
      const newTask = newTasks.get(id);
      if (!newTask) {
        this.emit({ type: 'task.deleted', id });
      } else if (
        signature(oldTask) !== signature(newTask) ||
        oldTask.fileName !== newTask.fileName ||
        oldTask.folder !== newTask.folder
      ) {
        this.emit({ type: 'task.updated', task: newTask });
      }
    }
    for (const [id, newTask] of newTasks) {
      if (!previous.has(id)) this.emit({ type: 'task.created', task: newTask });
    }
    if (previousInvalid !== JSON.stringify(invalid)) {
      this.emit({ type: 'invalid.changed' });
    }
  }
}
