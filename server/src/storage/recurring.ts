import fsp from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import {
  recurringConfigSchema,
  type Priority,
  type RecurringEvery,
  type RecurringTemplate,
} from '@task-tracker/shared';
import { formatZodError } from '../core/frontmatter.js';
import { TrackerError } from '../errors.js';
import type { Logger } from '../logger.js';
import type { TaskStore } from './store.js';

export const BUILTIN_TOOLS_SNAPSHOT_KEY = 'tools-snapshot-daily';

export const TOOLS_SNAPSHOT_JSON_EXAMPLE = `{
  "schema_version": 1,
  "generated_at": "2026-12-18T09:05:00Z",
  "generated_by": "deepseek-harness",
  "items": [
    {
      "name": "godot-mcp",
      "type": "mcp",
      "description": "Запуск сцен, скриншоты, правка нод",
      "status": "available",
      "tools": ["run_scene", "screenshot"]
    },
    {
      "name": "gdscript-style",
      "type": "skill",
      "description": "Стиль GDScript проекта",
      "status": "available"
    }
  ]
}`;

export function builtinToolsSnapshotTemplate(snapshotPathDisplay: string): RecurringTemplate {
  const description = `Обнови снимок инструментов, которые реально доступны тебе в этой сессии (MCP-серверы и скилы). Трекер сам ничего не сканирует: снимок пишет только агент.

1. Выпиши инструменты из своей текущей сессии. Не выдумывай недоступные инструменты и не читай конфиги harness самостоятельно.
2. Запиши файл \`${snapshotPathDisplay}\` строго по схеме (пример):

\`\`\`json
${TOOLS_SNAPSHOT_JSON_EXAMPLE}
\`\`\`

Правила схемы:
- \`schema_version\` — ровно 1;
- \`generated_at\` — текущее время в формате ISO 8601 UTC (например, ${new Date(0).toISOString()});
- \`generated_by\` — имя harness, например "deepseek-harness";
- \`items\` — массив без повторяющихся \`name\`; допустимые \`type\`: "mcp" или "skill"; \`status\`: "available" (по умолчанию) или "unavailable"; \`description\` — короткое описание; \`tools\` — необязательный список имён инструментов и только для \`type: "mcp"\`.

3. Перед завершением обязательно вызови MCP-инструмент \`validate_tools_snapshot\` и исправь ошибки, пока он не вернёт \`valid: true\`. Файл с ошибками не заменит предыдущий валидный снимок.
4. Вызови \`submit_for_review\` с кратким отчётом.`;

  return {
    key: BUILTIN_TOOLS_SNAPSHOT_KEY,
    title: 'Обновить снимок инструментов',
    description,
    every: 'daily',
    tags: ['system'],
    priority: 'high',
    ai_allowed: true,
    enabled: true,
    criteria: [
      `Файл ${snapshotPathDisplay} записан по схеме`,
      'validate_tools_snapshot вернул valid: true',
    ],
  };
}

export interface LoadedTemplate extends RecurringTemplate {
  builtin: boolean;
}

export interface RecurringTemplateStatus {
  key: string;
  title: string;
  every: RecurringEvery;
  tags: string[];
  priority: Priority;
  ai_allowed: boolean;
  enabled: boolean;
  builtin: boolean;
  open_task_id: number | null;
  last_created_at: string | null;
  due: boolean;
}

export interface RecurringStatus {
  running: boolean;
  last_check_at: string | null;
  next_check_at: string | null;
  templates: RecurringTemplateStatus[];
  errors: string[];
}

export interface SchedulerOptions {
  store: TaskStore;
  tasksDir: string;
  snapshotPathDisplay: string;
  logger: Logger;
  now?: () => Date;
  intervalMs?: number;
}

function periodMs(every: RecurringEvery): number {
  return every === 'weekly' ? 7 * 24 * 3_600_000 : 24 * 3_600_000;
}

/**
 * Creates recurring tasks from `recurring.yaml` plus the built-in daily
 * tools-snapshot task. At most one open card per template; missed periods do
 * not accumulate.
 */
export class RecurringScheduler {
  private readonly store: TaskStore;
  private readonly tasksDir: string;
  private readonly snapshotPathDisplay: string;
  private readonly logger: Logger;
  private readonly now: () => Date;
  private readonly intervalMs: number;
  private timer: NodeJS.Timeout | null = null;
  private lastCheckAt: string | null = null;
  private nextCheckAt: string | null = null;
  private errors: string[] = [];
  private started = false;

  constructor(options: SchedulerOptions) {
    this.store = options.store;
    this.tasksDir = options.tasksDir;
    this.snapshotPathDisplay = options.snapshotPathDisplay;
    this.logger = options.logger;
    this.now = options.now ?? (() => new Date());
    this.intervalMs = options.intervalMs ?? 3_600_000;
  }

  private async loadTemplates(): Promise<LoadedTemplate[]> {
    const builtin = builtinToolsSnapshotTemplate(this.snapshotPathDisplay);
    const map = new Map<string, LoadedTemplate>();
    map.set(builtin.key, { ...builtin, builtin: true });
    const errors: string[] = [];
    const file = path.join(this.tasksDir, 'recurring.yaml');
    try {
      const raw = await fsp.readFile(file, 'utf8');
      let data: unknown = YAML.parse(raw);
      if (Array.isArray(data)) data = { templates: data };
      if (data === null || data === undefined) data = { templates: [] };
      const parsed = recurringConfigSchema.safeParse(data);
      if (!parsed.success) {
        errors.push(`recurring.yaml невалиден: ${formatZodError(parsed.error).join('; ')}`);
      } else {
        for (const template of parsed.data.templates) {
          map.set(template.key, {
            ...template,
            criteria: template.criteria ?? [],
            builtin: template.key === BUILTIN_TOOLS_SNAPSHOT_KEY,
          });
        }
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        errors.push(
          `Не удалось прочитать recurring.yaml: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    this.errors = errors;
    for (const error of errors) this.logger.warn('scheduler', { error });
    return [...map.values()];
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    await this.checkOnce();
    this.timer = setInterval(() => {
      void this.checkOnce().catch((error: unknown) => {
        this.logger.error('scheduler check failed', { error: String(error) });
      });
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.started = false;
  }

  /** Run one scheduler check; returns ids of created tasks. */
  async checkOnce(): Promise<number[]> {
    const now = this.now();
    const templates = await this.loadTemplates();
    const createdIds: number[] = [];
    await this.store.runExclusive(async () => {
      await this.store.refreshUnlocked();
      for (const template of templates) {
        if (!template.enabled) continue;
        const tasks = this.store.listUnlocked();
        const withKey = tasks.filter((t) => t.frontmatter.recurring_key === template.key);
        const open = withKey.find((t) => t.frontmatter.status !== 'done');
        if (open) continue;
        let lastCreated: number | null = null;
        for (const task of withKey) {
          const t = Date.parse(task.frontmatter.created_at);
          if (lastCreated === null || t > lastCreated) lastCreated = t;
        }
        if (lastCreated !== null && now.getTime() - lastCreated < periodMs(template.every)) {
          continue;
        }
        const created = await this.store.createUnlocked({
          title: template.title,
          description: template.description,
          criteria: template.criteria.map((text) => ({ text, checked: false })),
          priority: template.priority,
          tags: template.tags,
          status: 'todo',
          ai_allowed: template.ai_allowed,
          created_by: 'agent',
          godot_refs: [],
          tool_hints: {},
          tool_hint_note: '',
          recurring_key: template.key,
          now: now.toISOString(),
        });
        createdIds.push(created.frontmatter.id);
        this.logger.info('создана повторяющаяся задача', {
          key: template.key,
          id: created.frontmatter.id,
        });
      }
    });
    this.lastCheckAt = now.toISOString();
    this.nextCheckAt = new Date(now.getTime() + this.intervalMs).toISOString();
    return createdIds;
  }

  /** Scheduler status for the UI/API. */
  async getStatus(): Promise<RecurringStatus> {
    const templates = await this.loadTemplates();
    return this.store.runExclusive(async () => {
      await this.store.refreshUnlocked();
      const tasks = this.store.listUnlocked();
      const now = this.now().getTime();
      const statuses: RecurringTemplateStatus[] = templates.map((template) => {
        const withKey = tasks.filter((t) => t.frontmatter.recurring_key === template.key);
        const open = withKey.find((t) => t.frontmatter.status !== 'done') ?? null;
        let lastCreated: number | null = null;
        let lastIso: string | null = null;
        for (const task of withKey) {
          const t = Date.parse(task.frontmatter.created_at);
          if (lastCreated === null || t > lastCreated) {
            lastCreated = t;
            lastIso = task.frontmatter.created_at;
          }
        }
        const due =
          template.enabled &&
          !open &&
          (lastCreated === null || now - lastCreated >= periodMs(template.every));
        return {
          key: template.key,
          title: template.title,
          every: template.every,
          tags: template.tags,
          priority: template.priority,
          ai_allowed: template.ai_allowed,
          enabled: template.enabled,
          builtin: template.builtin,
          open_task_id: open ? open.frontmatter.id : null,
          last_created_at: lastIso,
          due,
        };
      });
      return {
        running: this.started,
        last_check_at: this.lastCheckAt,
        next_check_at: this.nextCheckAt,
        templates: statuses,
        errors: [...this.errors],
      };
    });
  }

  /** Validate a recurring.yaml-like value (used by API for helpful errors). */
  static validateConfig(value: unknown): RecurringTemplate[] {
    const parsed = recurringConfigSchema.safeParse(value);
    if (!parsed.success) {
      throw new TrackerError(
        'VALIDATION_ERROR',
        `Некорректные шаблоны: ${formatZodError(parsed.error).join('; ')}`,
        400,
      );
    }
    return parsed.data.templates;
  }
}
