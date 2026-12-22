import {
  PRIORITIES,
  STATUSES,
  JOURNAL_TYPES,
  ACTORS,
  type Priority,
  type Status,
  type JournalType,
  type Actor,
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

export const ALL_STATUSES = STATUSES;
export const ALL_PRIORITIES = PRIORITIES;
export const ALL_JOURNAL_TYPES = JOURNAL_TYPES;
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
