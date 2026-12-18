import {
  PRIORITIES,
  STATUSES,
  JOURNAL_TYPES,
  TOOL_MODES,
  ACTORS,
  type Priority,
  type Status,
  type JournalType,
  type ToolMode,
  type Actor,
  type ToolHintEntry,
  type ToolHintsRaw,
  type ToolsConfig,
  type ToolsSnapshot,
  type ResolvedHint,
} from './schemas.js';

export const STATUS_LABELS: Record<Status, string> = {
  inbox: 'Inbox',
  todo: 'Todo',
  in_progress: 'In Progress',
  review: 'Review',
  blocked: 'Blocked',
  done: 'Done',
};

export const STATUS_LABELS_RU: Record<Status, string> = {
  inbox: 'Inbox',
  todo: 'Todo',
  in_progress: 'В работе',
  review: 'На проверке',
  blocked: 'Заблокировано',
  done: 'Готово',
};

export const PRIORITY_LABELS: Record<Priority, string> = {
  critical: 'Критический',
  high: 'Высокий',
  normal: 'Обычный',
  low: 'Низкий',
};

export const TOOL_MODE_LABELS: Record<ToolMode, string> = {
  recommend: 'рекомендовать',
  neutral: 'нейтрально',
  avoid: 'избегать',
};

export const JOURNAL_TYPE_LABELS: Record<JournalType, string> = {
  note: 'заметка',
  comment: 'комментарий',
  feedback: 'возврат на доработку',
  question: 'вопрос',
  answer: 'ответ',
  report: 'отчёт',
  status: 'статус',
};

export const ACTOR_LABELS: Record<Actor, string> = {
  human: 'человек',
  agent: 'агент',
};

export const PRIORITY_RANK: Record<Priority, number> = {
  critical: 0,
  high: 1,
  normal: 2,
  low: 3,
};

/** Sort tasks for `claim_next_task`: priority, then order, then id. */
export function compareForClaim(
  a: { priority: Priority; order: number; id: number },
  b: { priority: Priority; order: number; id: number },
): number {
  const p = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (p !== 0) return p;
  if (a.order !== b.order) return a.order - b.order;
  return a.id - b.id;
}

export interface NormalizedToolHint {
  mode: ToolMode;
  required: boolean;
}

export function normalizeToolHint(entry: ToolHintEntry): NormalizedToolHint {
  if (typeof entry === 'string') return { mode: entry, required: false };
  return { mode: entry.mode, required: entry.required ?? false };
}

export function normalizeToolHints(hints: ToolHintsRaw): Record<string, NormalizedToolHint> {
  const out: Record<string, NormalizedToolHint> = {};
  for (const [name, entry] of Object.entries(hints ?? {})) {
    out[name] = normalizeToolHint(entry);
  }
  return out;
}

/** Compact form written back to the task frontmatter. */
export function compactToolHints(hints: Record<string, NormalizedToolHint>): ToolHintsRaw {
  const out: ToolHintsRaw = {};
  for (const [name, hint] of Object.entries(hints)) {
    out[name] = hint.required ? { mode: hint.mode, required: true } : hint.mode;
  }
  return out;
}

/** Conflict priority inside the tag layer: avoid > recommend > neutral. */
const MODE_CONFLICT_RANK: Record<ToolMode, number> = {
  neutral: 1,
  recommend: 2,
  avoid: 3,
};

function strongerMode(a: ToolMode, b: ToolMode): ToolMode {
  return MODE_CONFLICT_RANK[a] >= MODE_CONFLICT_RANK[b] ? a : b;
}

/**
 * Compute the three hint layers for a task.
 * Layers: project `tools.<name>.mode`, then `tag_rules`, then card `tool_hints`.
 * A more specific (lower) layer overrides an upper one.
 */
export function computeResolvedHints(
  config: ToolsConfig,
  task: { tags: string[]; tool_hints: ToolHintsRaw; tool_hint_note?: string },
): ResolvedHint[] {
  const result = new Map<string, ResolvedHint>();
  const projectNotes = new Map<string, string>();

  for (const [name, tool] of Object.entries(config.tools ?? {})) {
    projectNotes.set(name, tool.note ?? '');
    result.set(name, {
      name,
      mode: tool.mode,
      required: false,
      note: tool.note ?? '',
      source: 'project',
    });
  }

  const tagModes = new Map<string, ToolMode>();
  for (const tag of task.tags ?? []) {
    const rule = config.tag_rules?.[tag];
    if (!rule) continue;
    const entries: Array<[string, ToolMode]> = Array.isArray(rule)
      ? rule.map((name) => [name, 'recommend' as ToolMode])
      : Object.entries(rule);
    for (const [name, mode] of entries) {
      const existing = tagModes.get(name);
      tagModes.set(name, existing ? strongerMode(existing, mode) : mode);
    }
  }
  for (const [name, mode] of tagModes) {
    result.set(name, {
      name,
      mode,
      required: false,
      note: projectNotes.get(name) ?? '',
      source: 'tag',
    });
  }

  const cardHints = normalizeToolHints(task.tool_hints ?? {});
  for (const [name, hint] of Object.entries(cardHints)) {
    result.set(name, {
      name,
      mode: hint.mode,
      required: hint.required,
      note: projectNotes.get(name) ?? '',
      source: 'card',
    });
  }

  return [...result.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export interface ToolBlockWarningContext {
  snapshot: ToolsSnapshot | null;
  snapshotErrors: string[];
  /** True when a file exists on disk, even if invalid. */
  snapshotPresent: boolean;
  stale: boolean;
  ageHours: number | null;
  maxAgeHours: number;
  snapshotPath: string;
}

export interface ToolsBlock {
  recommended: Array<{ name: string; note: string; required: boolean }>;
  avoid: Array<{ name: string; note: string }>;
  neutral: string[];
  warnings: string[];
  cardNote: string;
  text: string;
}

const SNAPSHOT_PATH_DEFAULT = 'tasks/tools-snapshot.json';

/** Build the "Инструменты" block returned by `claim_next_task`. */
export function buildToolsBlock(
  ctx: ToolBlockWarningContext,
  config: ToolsConfig,
  task: { tags: string[]; tool_hints: ToolHintsRaw; tool_hint_note?: string },
): ToolsBlock {
  const hints = computeResolvedHints(config, task);
  const snapshot = ctx.snapshot;
  const warnings: string[] = [];
  const snapshotPath = ctx.snapshotPath || SNAPSHOT_PATH_DEFAULT;

  if (ctx.snapshotErrors.length > 0) {
    const suffix = snapshot
      ? 'Используется предыдущая валидная версия снимка.'
      : 'Валидного снимка нет.';
    warnings.push(
      `Текущий файл снимка инструментов невалиден: ${ctx.snapshotErrors.join('; ')}. ${suffix}`,
    );
  }
  if (!snapshot) {
    if (!ctx.snapshotPresent || ctx.snapshotErrors.length === 0) {
      warnings.push(
        `Снимок инструментов отсутствует (${snapshotPath}). Доступность инструментов неизвестна — при сомнениях вызывай block_task.`,
      );
    }
  } else if (ctx.stale) {
    const age = ctx.ageHours === null ? '?' : ctx.ageHours.toFixed(1);
    warnings.push(
      `Снимок инструментов устарел: сформирован ${snapshot.generated_at}, возраст ${age} ч при допустимых ${ctx.maxAgeHours} ч.`,
    );
  }

  const recommended: ToolsBlock['recommended'] = [];
  const avoid: ToolsBlock['avoid'] = [];
  const neutral: string[] = [];

  if (snapshot) {
    for (const hint of hints) {
      if (hint.mode !== 'recommend') continue;
      const item = snapshot.items.find((i) => i.name === hint.name);
      if (!item) {
        warnings.push(
          `Рекомендуемый инструмент «${hint.name}» отсутствует в снимке инструментов. Не импровизируй: если без него задачу не выполнить, вызови block_task.`,
        );
      } else if (item.status === 'unavailable') {
        warnings.push(
          `Рекомендуемый инструмент «${hint.name}» помечен в снимке как unavailable. Если без него задачу не выполнить, вызови block_task.`,
        );
      }
    }
  }

  for (const hint of hints) {
    if (hint.mode === 'recommend') {
      recommended.push({ name: hint.name, note: hint.note, required: hint.required });
    } else if (hint.mode === 'avoid') {
      avoid.push({
        name: hint.name,
        note: hint.note || 'инструмент помечен как избегаемый для этой задачи',
      });
    } else {
      neutral.push(hint.name);
    }
  }

  const cardNote = (task.tool_hint_note ?? '').trim();
  const lines: string[] = ['## Инструменты'];
  lines.push('');
  if (recommended.length === 0) {
    lines.push('### Рекомендуемые');
    lines.push('- нет рекомендованных инструментов');
  } else {
    lines.push('### Рекомендуемые');
    for (const rec of recommended) {
      const required = rec.required ? ' **(обязательно)**' : '';
      const note = rec.note ? ` — ${rec.note}` : '';
      lines.push(`- ${rec.name}${required}${note}`);
    }
  }
  if (cardNote) {
    lines.push('');
    lines.push(`Заметка к задаче: ${cardNote}`);
  }
  if (avoid.length > 0) {
    lines.push('');
    lines.push('### Избегать');
    for (const item of avoid) {
      lines.push(`- ${item.name} — ${item.note}`);
    }
  }
  if (neutral.length > 0) {
    lines.push('');
    lines.push(`### Нейтрально: ${neutral.join(', ')}`);
  }
  if (warnings.length > 0) {
    lines.push('');
    lines.push('### Предупреждения');
    for (const warning of warnings) lines.push(`- ${warning}`);
  }

  return {
    recommended,
    avoid,
    neutral,
    warnings,
    cardNote,
    text: lines.join('\n'),
  };
}

export const ALL_STATUSES = STATUSES;
export const ALL_PRIORITIES = PRIORITIES;
export const ALL_JOURNAL_TYPES = JOURNAL_TYPES;
export const ALL_TOOL_MODES = TOOL_MODES;
export const ALL_ACTORS = ACTORS;

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
