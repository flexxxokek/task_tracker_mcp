import type { z } from 'zod';
import fsp from 'node:fs/promises';
import {
  addJournalHumanSchema,
  agentAddCriterionSchema,
  agentAddNoteSchema,
  agentAttachSchema,
  agentBlockTaskSchema,
  agentCheckCriterionSchema,
  agentClaimTaskSchema,
  agentCreateTaskSchema,
  agentSubmitForReviewSchema,
  answerTaskHumanSchema,
  bulkAiAllowedSchema,
  compareForClaim,
  createTaskHumanSchema,
  getTaskSchema,
  listTasksSchema,
  moveTaskHumanSchema,
  returnTaskHumanSchema,
  updateTaskHumanSchema,
  type Actor,
  type Attachment,
  type Criterion,
  type HumanJournalType,
  type JournalEntry,
  type JournalType,
  type TaskListResult,
  type TaskView,
} from '@task-tracker/shared';
import {
  addAttachmentFromBuffer,
  addAttachmentFromPath,
  listAttachments,
  normalizeAttachmentReference,
  removeAttachmentsDir,
  resolveAttachmentSource,
} from '../storage/attachments.js';
import { formatZodError } from './frontmatter.js';
import { TrackerError, taskNotFound, validationError } from '../errors.js';
import type { Logger } from '../logger.js';
import type { StoredTask, TaskData, TaskStore } from '../storage/store.js';
import { findSimilarTitles } from './similarity.js';

export interface ServiceOptions {
  store: TaskStore;
  projectDir: string;
  tasksDir: string;
  similarityThreshold: number;
  maxAttachmentBytes: number;
  logger: Logger;
  now?: () => Date;
}

export interface HumanListFilter {
  status?: string;
  tag?: string;
  ai_allowed?: boolean;
  search?: string;
  limit?: number;
}

export interface AgentListResult {
  tasks: Array<{
    id: number;
    title: string;
    status: string;
    priority: string;
    tags: string[];
  }>;
  count: number;
  message?: string;
}

export interface ClaimResult {
  claimed: boolean;
  reason?: 'already_in_progress' | 'no_tasks' | 'not_todo';
  message: string;
  task?: TaskView;
  feedback?: JournalEntry[];
  answer?: JournalEntry[];
  /** Escalation rule for the agent; present on a successful claim. */
  reminder?: string;
}

const BLOCK_TASK_REMINDER =
  'Если для продолжения не хватает данных, инструмента, доступа или требуется решение человека — открытые вопросы или варианты без выбранного в описании/доках, тег needs-decision, продуктовый/дизайнерский/балансовый выбор, противоречия в требованиях, нечем проверить критерий — ОБЯЗАТЕЛЬНО вызови block_task с одним конкретным вопросом и не продолжай работу над этой задачей. Не выбирай вариант сам, не делай молчаливых допущений, не задавай вопрос только в чате и не оставляй задачу in_progress. После block_task жди ответа человека (задача вернётся в todo с записью answer); если тебе поручена очередь задач — переходи к следующей задаче очереди.';

function claimReminder(task: TaskView, feedback: JournalEntry[]): string {
  const returned = feedback.some((entry) => entry.type === 'feedback')
    ? 'Задача возвращена на доработку (есть feedback): если в комментарии возврата есть новые требования, которых ещё нет в критериях готовности, ОБЯЗАТЕЛЬНО добавь их через add_criterion до завершения работы (очень желательная практика), затем отмечай критерии через check_criterion. '
    : '';
  const needsDecision = task.tags.includes('needs-decision')
    ? 'Задача помечена needs-decision: если в описании или журнале всё ещё нет принятого человеком решения, сначала вызови block_task и остановись. '
    : '';
  return `${returned}${needsDecision}${BLOCK_TASK_REMINDER}`;
}

function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw validationError(
      `Некорректные данные: ${formatZodError(result.error).join('; ')}`,
      formatZodError(result.error),
    );
  }
  return result.data;
}

function cloneData(task: TaskData): TaskData {
  return {
    frontmatter: {
      ...task.frontmatter,
      tags: [...task.frontmatter.tags],
      godot_refs: [...task.frontmatter.godot_refs],
    },
    description: task.description,
    criteria: task.criteria.map((c) => ({ ...c })),
    journal: task.journal.map((j) => ({
      ...j,
      tools_used: [...j.tools_used],
      attachments: [...j.attachments],
    })),
  };
}

/**
 * Journal `status` entries created by manual human moves in older versions.
 * The current version only writes `review → done` for humans (accept); all
 * other human status transitions were board drags/selects and are not logged.
 */
function isLegacyManualStatusEntry(entry: JournalEntry): boolean {
  return (
    entry.type === 'status' && entry.actor === 'human' && entry.text.trim() !== 'review → done'
  );
}

/** Core rules shared by the HTTP API (human) and the MCP adapter (agent). */
export class TrackerService {
  readonly store: TaskStore;
  readonly projectDir: string;
  readonly tasksDir: string;
  readonly similarityThreshold: number;
  readonly maxAttachmentBytes: number;
  private readonly logger: Logger;
  private readonly now: () => Date;

  constructor(options: ServiceOptions) {
    this.store = options.store;
    this.projectDir = options.projectDir;
    this.tasksDir = options.tasksDir;
    this.similarityThreshold = options.similarityThreshold;
    this.maxAttachmentBytes = options.maxAttachmentBytes;
    this.logger = options.logger;
    this.now = options.now ?? (() => new Date());
  }

  // ── helpers ──────────────────────────────────────────────────────────────

  private nowIso(): string {
    return this.now().toISOString();
  }

  private entry(
    actor: Actor,
    type: JournalType,
    text: string,
    extra?: { tools_used?: string[]; attachments?: string[] },
  ): JournalEntry {
    return {
      time: this.nowIso(),
      actor,
      type,
      text,
      tools_used: extra?.tools_used ?? [],
      attachments: extra?.attachments ?? [],
    };
  }

  private withState<T>(fn: () => T | Promise<T>): Promise<T> {
    return this.store.runExclusive(async () => {
      await this.store.refreshUnlocked();
      return await fn();
    });
  }

  private visibleUnlocked(id: number) {
    const task = this.store.getUnlocked(id);
    if (!task || !task.frontmatter.ai_allowed) throw taskNotFound(id);
    return task;
  }

  private requireHumanUnlocked(id: number) {
    return this.store.requireUnlocked(id);
  }

  /** Build the full UI/API view of a task. */
  buildTaskView(
    task: TaskData & { fileName: string; folder: 'items' | 'items-private' },
  ): TaskView {
    const warnings: string[] = [];
    if (!task.frontmatter.ai_allowed && task.frontmatter.status === 'in_progress') {
      warnings.push(
        'Флаг «Может выполнять ИИ» снят, но задача осталась в работе — агент ещё мог начать работу.',
      );
    }
    return {
      id: task.frontmatter.id,
      title: task.frontmatter.title,
      status: task.frontmatter.status,
      priority: task.frontmatter.priority,
      tags: [...task.frontmatter.tags],
      ai_allowed: task.frontmatter.ai_allowed,
      created_by: task.frontmatter.created_by,
      created_at: task.frontmatter.created_at,
      updated_at: task.frontmatter.updated_at,
      order: task.frontmatter.order,
      godot_refs: [...task.frontmatter.godot_refs],
      description: task.description,
      criteria: task.criteria.map((c) => ({ ...c })),
      journal: task.journal.map((j) => ({ ...j })),
      attachments: listAttachments(this.tasksDir, task.frontmatter.id),
      fileName: task.fileName,
      folder: task.folder,
      warnings,
    };
  }

  private viewUnlocked(id: number): TaskView {
    return this.buildTaskView(this.requireHumanUnlocked(id));
  }

  // ── human operations (HTTP API / UI) ─────────────────────────────────────

  async listTasksHuman(filter: HumanListFilter = {}): Promise<TaskListResult> {
    return this.withState(() => {
      const tasks = this.store.listUnlocked().map((t) => this.buildTaskView(t));
      const search = filter.search?.trim().toLowerCase();
      const filtered = tasks.filter((task) => {
        if (filter.status && task.status !== filter.status) return false;
        if (filter.tag && !task.tags.includes(filter.tag)) return false;
        if (filter.ai_allowed !== undefined && task.ai_allowed !== filter.ai_allowed) return false;
        if (search) {
          const haystack = [
            task.title,
            task.description,
            task.tags.join(' '),
            task.criteria.map((c) => c.text).join(' '),
            task.journal.map((j) => j.text).join(' '),
          ]
            .join('\n')
            .toLowerCase();
          if (!haystack.includes(search)) return false;
        }
        return true;
      });
      const limited = filter.limit ? filtered.slice(0, filter.limit) : filtered;
      return { tasks: limited, invalid: this.store.listInvalidUnlocked() };
    });
  }

  async getTaskHuman(id: number): Promise<TaskView> {
    return this.withState(() => this.viewUnlocked(id));
  }

  async createTaskHuman(input: unknown): Promise<TaskView> {
    const data = parseInput(createTaskHumanSchema, input);
    return this.withState(async () => {
      const created = await this.store.createUnlocked({
        title: data.title,
        description: data.description,
        criteria: data.criteria
          .map((text) => ({ text: text.trim(), checked: false }))
          .filter((c) => c.text),
        priority: data.priority,
        tags: data.tags,
        status: data.status,
        ai_allowed: data.ai_allowed,
        created_by: 'human',
        godot_refs: data.godot_refs,
        now: this.nowIso(),
      });
      return this.buildTaskView(created);
    });
  }

  async updateTaskHuman(id: number, input: unknown): Promise<TaskView> {
    const data = parseInput(updateTaskHumanSchema, input);
    return this.withState(async () => {
      const updated = await this.store.updateUnlocked(id, (task) => {
        const next = cloneData(task);
        const fm = next.frontmatter;
        if (data.title !== undefined) fm.title = data.title;
        if (data.description !== undefined) next.description = data.description;
        if (data.priority !== undefined) fm.priority = data.priority;
        if (data.tags !== undefined) fm.tags = data.tags;
        if (data.ai_allowed !== undefined) fm.ai_allowed = data.ai_allowed;
        if (data.godot_refs !== undefined) fm.godot_refs = data.godot_refs;
        if (data.criteria !== undefined) {
          next.criteria = data.criteria.map((c) => ({ text: c.text.trim(), checked: c.checked }));
        }
        if (data.order !== undefined) fm.order = data.order;
        return next;
      });
      return this.buildTaskView(updated);
    });
  }

  async moveTaskHuman(id: number, input: unknown): Promise<TaskView> {
    const data = parseInput(moveTaskHumanSchema, input);
    return this.withState(async () => {
      const updated = await this.store.updateUnlocked(id, (task) => {
        const next = cloneData(task);
        const from = next.frontmatter.status;
        if (from !== data.status) {
          // Manual moves on the board (drag or the status select) are UI/triage
          // actions, not work history: keep the journal for meaningful records
          // (notes, comments, feedback, answers, reports, questions).
          next.frontmatter.status = data.status;
        }
        if (data.order !== undefined) next.frontmatter.order = data.order;
        return next;
      });
      return this.buildTaskView(updated);
    });
  }

  /**
   * Human maintenance: drop legacy `status` entries from manual board moves
   * that the current version no longer writes, across all tasks of a
   * workspace. Tasks are rewritten without changing updated_at.
   */
  async cleanupLegacyJournalHuman(): Promise<{ removed: number; tasksChanged: number }> {
    return this.withState(async () => {
      let removed = 0;
      let tasksChanged = 0;
      for (const task of this.store.listUnlocked()) {
        const count = task.journal.filter(isLegacyManualStatusEntry).length;
        if (count === 0) continue;
        await this.store.updateUnlocked(
          task.frontmatter.id,
          (current) => {
            const next = cloneData(current);
            next.journal = next.journal.filter((entry) => !isLegacyManualStatusEntry(entry));
            return next;
          },
          { touch: false },
        );
        removed += count;
        tasksChanged += 1;
      }
      return { removed, tasksChanged };
    });
  }

  async deleteTaskHuman(id: number): Promise<{ id: number; deleted: true }> {
    return this.withState(async () => {
      await this.store.deleteUnlocked(id);
      await removeAttachmentsDir(this.tasksDir, id);
      return { id, deleted: true as const };
    });
  }

  async addJournalHuman(id: number, input: unknown): Promise<TaskView> {
    const data = parseInput(addJournalHumanSchema, input);
    return this.withState(async () => {
      const updated = await this.store.updateUnlocked(id, (task) => {
        const next = cloneData(task);
        next.journal.push(this.entry('human', data.type as HumanJournalType, data.text));
        return next;
      });
      return this.buildTaskView(updated);
    });
  }

  async deleteJournalHuman(id: number, index: number): Promise<TaskView> {
    if (!Number.isInteger(index) || index < 1) {
      throw validationError('Некорректный номер записи журнала');
    }
    return this.withState(async () => {
      const updated = await this.store.updateUnlocked(id, (task) => {
        const next = cloneData(task);
        const idx = index - 1;
        if (idx >= next.journal.length) {
          throw new TrackerError(
            'VALIDATION_ERROR',
            `Записи журнала с номером ${index} не существует.`,
            400,
          );
        }
        const entry = next.journal[idx];
        const humanOwned =
          entry.actor === 'human' &&
          (entry.type === 'comment' || entry.type === 'feedback' || entry.type === 'answer');
        if (!humanOwned) {
          throw new TrackerError(
            'FORBIDDEN',
            'Удалять можно только собственные записи журнала человека (comment, feedback, answer).',
            403,
          );
        }
        next.journal.splice(idx, 1);
        return next;
      });
      return this.buildTaskView(updated);
    });
  }

  async acceptTaskHuman(id: number): Promise<TaskView> {
    return this.withState(async () => {
      const updated = await this.store.updateUnlocked(id, (task) => {
        const next = cloneData(task);
        if (next.frontmatter.status !== 'review') {
          throw new TrackerError(
            'INVALID_TRANSITION',
            `Принять задачу можно только из Review (сейчас ${next.frontmatter.status}).`,
            409,
          );
        }
        next.frontmatter.status = 'done';
        next.journal.push(this.entry('human', 'status', 'review → done'));
        return next;
      });
      return this.buildTaskView(updated);
    });
  }

  async returnTaskHuman(id: number, input: unknown): Promise<TaskView> {
    const data = parseInput(returnTaskHumanSchema, input);
    return this.withState(async () => {
      const updated = await this.store.updateUnlocked(id, (task) => {
        const next = cloneData(task);
        if (next.frontmatter.status !== 'review') {
          throw new TrackerError(
            'INVALID_TRANSITION',
            `Вернуть на доработку можно только задачу из Review (сейчас ${next.frontmatter.status}).`,
            409,
          );
        }
        next.frontmatter.status = 'todo';
        next.journal.push(this.entry('human', 'feedback', data.comment));
        return next;
      });
      return this.buildTaskView(updated);
    });
  }

  async answerTaskHuman(id: number, input: unknown): Promise<TaskView> {
    const data = parseInput(answerTaskHumanSchema, input);
    return this.withState(async () => {
      const updated = await this.store.updateUnlocked(id, (task) => {
        const next = cloneData(task);
        if (next.frontmatter.status !== 'blocked') {
          throw new TrackerError(
            'INVALID_TRANSITION',
            `Ответить можно только на задачу из Blocked (сейчас ${next.frontmatter.status}).`,
            409,
          );
        }
        next.frontmatter.status = 'todo';
        next.journal.push(this.entry('human', 'answer', data.answer));
        return next;
      });
      return this.buildTaskView(updated);
    });
  }

  async bulkSetAiAllowedHuman(input: unknown): Promise<{ updated: number[]; tasks: TaskView[] }> {
    const data = parseInput(bulkAiAllowedSchema, input);
    return this.withState(async () => {
      const updatedIds: number[] = [];
      for (const id of data.ids) {
        const task = this.store.getUnlocked(id);
        if (!task) continue;
        if (task.frontmatter.ai_allowed === data.ai_allowed) continue;
        await this.store.updateUnlocked(id, (current) => {
          const next = cloneData(current);
          next.frontmatter.ai_allowed = data.ai_allowed;
          return next;
        });
        updatedIds.push(id);
      }
      const tasks = [...new Set([...updatedIds, ...data.ids])]
        .map((id) => this.store.getUnlocked(id))
        .filter((t): t is NonNullable<typeof t> => Boolean(t))
        .map((t) => this.buildTaskView(t));
      return { updated: updatedIds, tasks };
    });
  }

  async uploadAttachmentHuman(
    id: number,
    fileName: string,
    data: Buffer,
    caption?: string,
  ): Promise<{ attachment: Attachment; task: TaskView }> {
    if (data.length > this.maxAttachmentBytes) {
      throw new TrackerError(
        'ATTACH_TOO_LARGE',
        `Файл больше допустимого размера (${Math.round(this.maxAttachmentBytes / (1024 * 1024))} МБ).`,
        413,
      );
    }
    return this.withState(async () => {
      this.requireHumanUnlocked(id);
      const result = await addAttachmentFromBuffer(this.tasksDir, id, fileName, data, caption);
      const task = await this.store.updateUnlocked(id, (current) => cloneData(current));
      return { attachment: result.attachment, task: this.buildTaskView(task) };
    });
  }

  // ── agent operations (MCP) ───────────────────────────────────────────────

  async agentListTasks(input: unknown): Promise<AgentListResult> {
    const data = parseInput(listTasksSchema, input);
    return this.withState(() => {
      const limit = data.limit ?? 100;
      const tasks = this.store
        .listUnlocked()
        .filter((t) => t.frontmatter.ai_allowed)
        .filter((t) => (data.status ? t.frontmatter.status === data.status : true))
        .filter((t) => (data.tag ? t.frontmatter.tags.includes(data.tag) : true))
        .sort((a, b) => compareForClaim(a.frontmatter, b.frontmatter))
        .slice(0, limit)
        .map((t) => ({
          id: t.frontmatter.id,
          title: t.frontmatter.title,
          status: t.frontmatter.status,
          priority: t.frontmatter.priority,
          tags: [...t.frontmatter.tags],
        }));
      return {
        tasks,
        count: tasks.length,
        ...(tasks.length === 0 ? { message: 'Подходящих задач нет.' } : {}),
      };
    });
  }

  async agentGetTask(input: unknown): Promise<TaskView> {
    const data = parseInput(getTaskSchema, input);
    return this.withState(() => this.buildTaskView(this.visibleUnlocked(data.id)));
  }

  async agentCreateTask(input: unknown): Promise<Record<string, unknown>> {
    const data = parseInput(agentCreateTaskSchema, input);
    return this.withState(async () => {
      const visible = this.store.listUnlocked().filter((t) => t.frontmatter.ai_allowed);
      const similar = findSimilarTitles(
        data.title,
        visible.map((t) => ({ id: t.frontmatter.id, title: t.frontmatter.title })),
        this.similarityThreshold,
      );
      if (similar.length > 0 && !data.force) {
        const list = similar
          .slice(0, 5)
          .map((m) => `#${m.id} «${m.title}» (схожесть ${(m.score * 100).toFixed(0)}%)`)
          .join('; ');
        return {
          created: false,
          reason: 'similar_exists',
          similar,
          message: `Похожая задача уже есть: ${list}. Если это действительно новая задача, повтори create_task с force: true.`,
        };
      }
      const created = await this.store.createUnlocked({
        title: data.title,
        description: data.description,
        criteria: data.criteria
          .map((text) => ({ text: text.trim(), checked: false }))
          .filter((c) => c.text),
        priority: data.priority,
        tags: data.tags,
        status: 'inbox',
        ai_allowed: true,
        created_by: 'agent',
        godot_refs: data.godot_refs,
        now: this.nowIso(),
      });
      return {
        created: true,
        task: this.buildTaskView(created),
        message: `Задача #${created.frontmatter.id} создана в Inbox.`,
      };
    });
  }

  async agentClaimNext(input: unknown): Promise<ClaimResult> {
    const data = parseInput(listTasksSchema.pick({ tag: true }), input ?? {}) as { tag?: string };
    return this.withState(async () => {
      const visible = this.store.listUnlocked().filter((t) => t.frontmatter.ai_allowed);
      const inProgress = visible.find((t) => t.frontmatter.status === 'in_progress');
      if (inProgress) {
        return {
          claimed: false,
          reason: 'already_in_progress',
          message: `У агента уже есть задача в работе: #${inProgress.frontmatter.id} «${inProgress.frontmatter.title}». Сначала заверши её через submit_for_review или block_task.`,
          task: this.buildTaskView(inProgress),
        };
      }
      const candidates = visible
        .filter((t) => t.frontmatter.status === 'todo')
        .filter((t) => (data.tag ? t.frontmatter.tags.includes(data.tag) : true))
        .sort((a, b) => compareForClaim(a.frontmatter, b.frontmatter));
      const chosen = candidates[0];
      if (!chosen) {
        return {
          claimed: false,
          reason: 'no_tasks',
          message: data.tag
            ? `Нет доступных задач в todo с тегом «${data.tag}».`
            : 'Нет доступных задач в todo.',
        };
      }
      return this.claimUnlocked(chosen);
    });
  }

  /** Take one concrete visible task from todo; shared by claim_next_task and claim_task. */
  private async claimUnlocked(task: StoredTask): Promise<ClaimResult> {
    const updated = await this.store.updateUnlocked(task.frontmatter.id, (current) => {
      const next = cloneData(current);
      next.frontmatter.status = 'in_progress';
      next.journal.push(this.entry('agent', 'status', 'todo → in_progress'));
      return next;
    });
    const view = this.buildTaskView(updated);
    const feedback = view.journal.filter((j) => j.type === 'feedback' || j.type === 'answer');
    return {
      claimed: true,
      message: `Задача #${view.id} «${view.title}» взята в работу.`,
      task: view,
      feedback,
      answer: feedback,
      reminder: claimReminder(view, feedback),
    };
  }

  /**
   * Take a specific task from todo by id. Used when the human hands a
   * concrete card to the agent ("Начинай ... задача: #42").
   */
  async agentClaimTask(input: unknown): Promise<ClaimResult> {
    const data = parseInput(agentClaimTaskSchema, input);
    return this.withState(async () => {
      const target = this.visibleUnlocked(data.id);
      const visible = this.store.listUnlocked().filter((t) => t.frontmatter.ai_allowed);
      const inProgress = visible.find((t) => t.frontmatter.status === 'in_progress');
      if (inProgress) {
        if (inProgress.frontmatter.id === target.frontmatter.id) {
          return {
            claimed: false,
            reason: 'already_in_progress',
            message: `Задача #${target.frontmatter.id} уже находится в работе.`,
            task: this.buildTaskView(inProgress),
          };
        }
        return {
          claimed: false,
          reason: 'already_in_progress',
          message: `У агента уже есть задача в работе: #${inProgress.frontmatter.id} «${inProgress.frontmatter.title}». Сначала заверши её через submit_for_review или block_task.`,
          task: this.buildTaskView(inProgress),
        };
      }
      if (target.frontmatter.status !== 'todo') {
        return {
          claimed: false,
          reason: 'not_todo',
          message: `Задачу #${data.id} нельзя взять: она в статусе ${target.frontmatter.status}, а взять можно только задачу из todo.`,
          task: this.buildTaskView(target),
        };
      }
      return this.claimUnlocked(target);
    });
  }

  async agentAddNote(input: unknown): Promise<Record<string, unknown>> {
    const data = parseInput(agentAddNoteSchema, input);
    return this.withState(async () => {
      this.visibleUnlocked(data.id);
      const updated = await this.store.updateUnlocked(data.id, (task) => {
        const next = cloneData(task);
        if (!['todo', 'in_progress', 'review'].includes(next.frontmatter.status)) {
          throw new TrackerError(
            'INVALID_TRANSITION',
            `Заметку можно добавить только в задаче со статусом todo, in_progress или review (сейчас ${next.frontmatter.status}).`,
            409,
          );
        }
        next.journal.push(this.entry('agent', 'note', data.text, { tools_used: data.tools_used }));
        return next;
      });
      return {
        ok: true,
        task_id: data.id,
        entry: updated.journal[updated.journal.length - 1],
      };
    });
  }

  async agentAddCriterion(input: unknown): Promise<Record<string, unknown>> {
    const data = parseInput(agentAddCriterionSchema, input);
    return this.withState(async () => {
      this.visibleUnlocked(data.id);
      const text = data.text.trim();
      let added = false;
      let index = 0;
      let resultCriteria: Criterion[] = [];
      const updated = await this.store.updateUnlocked(data.id, (task) => {
        const next = cloneData(task);
        if (next.frontmatter.status !== 'in_progress') {
          throw new TrackerError(
            'INVALID_TRANSITION',
            `Добавлять критерии готовности можно только задаче в работе (сейчас ${next.frontmatter.status}).`,
            409,
          );
        }
        const existing = next.criteria.findIndex((criterion) => criterion.text.trim() === text);
        if (existing >= 0) {
          index = existing + 1;
        } else {
          next.criteria.push({ text, checked: false });
          added = true;
          index = next.criteria.length;
        }
        resultCriteria = next.criteria.map((criterion) => ({ ...criterion }));
        return next;
      });
      void updated;
      return {
        ok: true,
        task_id: data.id,
        added,
        index,
        criteria: resultCriteria,
      };
    });
  }

  async agentCheckCriterion(input: unknown): Promise<Record<string, unknown>> {
    const data = parseInput(agentCheckCriterionSchema, input);
    return this.withState(async () => {
      this.visibleUnlocked(data.id);
      let resultCriteria: Criterion[] = [];
      const updated = await this.store.updateUnlocked(data.id, (task) => {
        const next = cloneData(task);
        if (next.frontmatter.status !== 'in_progress') {
          throw new TrackerError(
            'INVALID_TRANSITION',
            `Отмечать критерии можно только у задачи в работе (сейчас ${next.frontmatter.status}).`,
            409,
          );
        }
        const idx = data.index - 1;
        if (idx < 0 || idx >= next.criteria.length) {
          throw new TrackerError(
            'VALIDATION_ERROR',
            `Критерий с номером ${data.index} не найден (в задаче ${next.criteria.length} критериев).`,
            400,
          );
        }
        next.criteria[idx] = { ...next.criteria[idx], checked: data.checked };
        resultCriteria = next.criteria.map((c) => ({ ...c }));
        return next;
      });
      void updated;
      return {
        ok: true,
        task_id: data.id,
        index: data.index,
        checked: data.checked,
        criteria: resultCriteria,
      };
    });
  }

  async agentAttach(input: unknown): Promise<Record<string, unknown>> {
    const data = parseInput(agentAttachSchema, input);
    return this.withState(async () => {
      this.visibleUnlocked(data.id);
      const status = this.visibleUnlocked(data.id).frontmatter.status;
      if (!['todo', 'in_progress', 'review'].includes(status)) {
        throw new TrackerError(
          'INVALID_TRANSITION',
          `Прикреплять файлы можно только в задаче со статусом todo, in_progress или review (сейчас ${status}).`,
          409,
        );
      }
      const sourcePath = resolveAttachmentSource(this.projectDir, this.tasksDir, data.path);
      const { size } = await fsp.stat(sourcePath);
      if (size > this.maxAttachmentBytes) {
        throw new TrackerError(
          'ATTACH_TOO_LARGE',
          `Файл больше допустимого размера (${Math.round(this.maxAttachmentBytes / (1024 * 1024))} МБ).`,
          413,
        );
      }
      const result = await addAttachmentFromPath(this.tasksDir, data.id, sourcePath, data.caption);
      await this.store.updateUnlocked(data.id, (current) => cloneData(current));
      return {
        ok: true,
        task_id: data.id,
        path: result.attachment.path,
        attachment: result.attachment,
        reused: result.reused,
        message: `Файл прикреплён: ${result.attachment.path}. Ссылку на него укажи в add_note или submit_for_review (attachment_paths).`,
      };
    });
  }

  async agentSubmitForReview(input: unknown): Promise<Record<string, unknown>> {
    const data = parseInput(agentSubmitForReviewSchema, input);
    return this.withState(async () => {
      this.visibleUnlocked(data.id);
      const normalized = data.attachment_paths.map((ref) =>
        normalizeAttachmentReference(this.tasksDir, data.id, ref),
      );
      let unchecked: Criterion[] = [];
      const updated = await this.store.updateUnlocked(data.id, (task) => {
        const next = cloneData(task);
        if (next.frontmatter.status !== 'in_progress') {
          throw new TrackerError(
            'INVALID_TRANSITION',
            `Отправить на проверку можно только задачу в работе (сейчас ${next.frontmatter.status}).`,
            409,
          );
        }
        unchecked = next.criteria.filter((c) => !c.checked).map((c) => ({ ...c }));
        next.journal.push(this.entry('agent', 'report', data.summary, { attachments: normalized }));
        next.frontmatter.status = 'review';
        return next;
      });
      const warnings =
        unchecked.length > 0
          ? [
              `Не отмечены критерии готовности: ${unchecked
                .map((c, i) => `#${i + 1}`)
                .join(', ')}. Задача всё равно отправлена на проверку.`,
            ]
          : [];
      return {
        ok: true,
        task_id: data.id,
        status: updated.frontmatter.status,
        warnings,
        unchecked_criteria: unchecked.map((c) => c.text),
        task: this.buildTaskView(updated),
      };
    });
  }

  async agentBlockTask(input: unknown): Promise<Record<string, unknown>> {
    const data = parseInput(agentBlockTaskSchema, input);
    return this.withState(async () => {
      this.visibleUnlocked(data.id);
      const updated = await this.store.updateUnlocked(data.id, (task) => {
        const next = cloneData(task);
        if (next.frontmatter.status !== 'in_progress') {
          throw new TrackerError(
            'INVALID_TRANSITION',
            `Заблокировать можно только задачу в работе (сейчас ${next.frontmatter.status}).`,
            409,
          );
        }
        next.journal.push(this.entry('agent', 'question', data.question));
        next.frontmatter.status = 'blocked';
        return next;
      });
      return {
        ok: true,
        task_id: data.id,
        status: updated.frontmatter.status,
        message: 'Задача заблокирована и ждёт ответа человека.',
      };
    });
  }

  logAgentCall(
    tool: string,
    taskId: number | undefined,
    outcome: 'ok' | 'error',
    detail?: string,
  ): void {
    this.logger.info('mcp call', {
      actor: 'agent',
      tool,
      task_id: taskId ?? null,
      outcome,
      ...(detail ? { detail } : {}),
    });
  }
}

export { taskNotFound };
