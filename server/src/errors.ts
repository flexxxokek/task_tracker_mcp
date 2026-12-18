export type ErrorCode =
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'INVALID_TRANSITION'
  | 'FORBIDDEN'
  | 'CONFLICT'
  | 'INVALID_TASK_FILE'
  | 'ATTACH_OUTSIDE_PROJECT'
  | 'ATTACH_TYPE_NOT_ALLOWED'
  | 'ATTACH_TOO_LARGE'
  | 'ATTACH_NOT_FOUND'
  | 'INTERNAL_ERROR';

const DEFAULT_STATUS: Record<ErrorCode, number> = {
  NOT_FOUND: 404,
  VALIDATION_ERROR: 400,
  INVALID_TRANSITION: 409,
  FORBIDDEN: 403,
  CONFLICT: 409,
  INVALID_TASK_FILE: 422,
  ATTACH_OUTSIDE_PROJECT: 403,
  ATTACH_TYPE_NOT_ALLOWED: 415,
  ATTACH_TOO_LARGE: 413,
  ATTACH_NOT_FOUND: 404,
  INTERNAL_ERROR: 500,
};

/** Expected, user-facing tracker error. */
export class TrackerError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, status?: number, details?: unknown) {
    super(message);
    this.name = 'TrackerError';
    this.code = code;
    this.status = status ?? DEFAULT_STATUS[code];
    this.details = details;
  }
}

/**
 * The single not-found message. It is identical for missing tasks, invalid task
 * files, duplicated ids and tasks hidden from the agent (`ai_allowed = false`).
 */
export function taskNotFound(id: number): TrackerError {
  return new TrackerError('NOT_FOUND', `Задача с id=${id} не найдена.`, 404);
}

export function validationError(message: string, details?: unknown): TrackerError {
  return new TrackerError('VALIDATION_ERROR', message, 400, details);
}
