import {
  formatDateTime,
  JOURNAL_TYPE_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  TOOL_MODE_LABELS,
  type JournalType,
  type Priority,
  type Status,
  type ToolMode,
} from '@task-tracker/shared';

export { formatDateTime, JOURNAL_TYPE_LABELS, PRIORITY_LABELS, STATUS_LABELS, TOOL_MODE_LABELS };
export type { JournalType, Priority, Status, ToolMode };

export const STATUSES: Status[] = ['inbox', 'todo', 'in_progress', 'review', 'blocked', 'done'];

export const STATUS_COLUMNS: Array<{
  status: Status;
  label: string;
  waitingBadge?: boolean;
  collapsible?: boolean;
  quickAdd?: boolean;
}> = [
  { status: 'inbox', label: 'Inbox', quickAdd: true },
  { status: 'todo', label: 'Todo', quickAdd: true },
  { status: 'in_progress', label: 'In Progress' },
  { status: 'review', label: 'Review', waitingBadge: true },
  { status: 'blocked', label: 'Blocked', waitingBadge: true },
  { status: 'done', label: 'Done', collapsible: true },
];

export const PRIORITIES: Priority[] = ['critical', 'high', 'normal', 'low'];
export const TOOL_MODES: ToolMode[] = ['recommend', 'neutral', 'avoid'];

export function statusLabel(status: string): string {
  return STATUS_LABELS[status as Status] ?? status;
}

export function priorityLabel(priority: string): string {
  return PRIORITY_LABELS[priority as Priority] ?? priority;
}

export function journalTypeLabel(type: string): string {
  return JOURNAL_TYPE_LABELS[type as JournalType] ?? type;
}

export function toolModeLabel(mode: string): string {
  return TOOL_MODE_LABELS[mode as ToolMode] ?? mode;
}

export function relativeTime(iso: string, now = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const diff = Math.round((now - t) / 1000);
  if (diff < 60) return 'только что';
  if (diff < 3600) return `${Math.round(diff / 60)} мин назад`;
  if (diff < 86400) return `${Math.round(diff / 3600)} ч назад`;
  return formatDateTime(iso);
}

export function formatDate(iso: string): string {
  return formatDateTime(iso);
}

export function criteriaProgress(criteria: Array<{ checked: boolean }>): {
  checked: number;
  total: number;
} {
  return { checked: criteria.filter((c) => c.checked).length, total: criteria.length };
}

export function parseTagsInput(value: string): string[] {
  return [
    ...new Set(
      value
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
}

export function parseLines(value: string): string[] {
  return value
    .split('\n')
    .map((t) => t.trim())
    .filter(Boolean);
}

export function sortByOrder<T extends { order: number; id: number }>(tasks: T[]): T[] {
  return [...tasks].sort((a, b) => a.order - b.order || a.id - b.id);
}

export function cardSortableId(id: number): string {
  return `task:${id}`;
}

export function columnDroppableId(status: Status): string {
  return `column:${status}`;
}
