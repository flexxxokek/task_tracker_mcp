import type {
  Attachment,
  CreateTaskHumanInput,
  InvalidTaskFile,
  MoveTaskHumanInput,
  TaskListResult,
  TaskView,
  UpdateTaskHumanInput,
} from '@task-tracker/shared';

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

export interface WorkspaceListResponse {
  workspaces: WorkspaceInfo[];
  active: string;
  default: string;
  lastWorkspace: string | null;
  recent: string[];
}

export interface DshWorkspaceSuggestion {
  title: string;
  path: string;
  registered: boolean;
  workspaceId?: string;
}

/** Payload for handing a concrete task to a DeepSeek Harness session. */
export interface HandoffRequest {
  workspace: WorkspaceInfo;
  task: TaskView;
  prompt: string;
  agentPreset?: string;
}

export type HandoffHandler = (request: HandoffRequest) => Promise<void>;

/** Payload for handing every AI-visible task in Todo to one agent session. */
export interface BatchHandoffRequest {
  workspace: WorkspaceInfo;
  tasks: TaskView[];
  prompt: string;
  agentPreset?: string;
}

export type BatchHandoffHandler = (request: BatchHandoffRequest) => Promise<void>;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export interface TaskFilter {
  status?: string;
  tag?: string;
  aiAllowed?: boolean;
  search?: string;
}

async function parseError(response: Response): Promise<ApiError> {
  let code = 'ERROR';
  let message = `Ошибка сервера (${response.status})`;
  try {
    const data = (await response.json()) as { error?: { code?: string; message?: string } };
    if (data.error?.code) code = data.error.code;
    if (data.error?.message) message = data.error.message;
  } catch {
    // ignore non-JSON error body
  }
  return new ApiError(response.status, code, message);
}

/**
 * REST + SSE client. `base` is '' for same-origin or 'http://127.0.0.1:4317'
 * in DeepSeek Harness. With `workspaceId` all data calls are scoped to
 * `/api/workspaces/<id>`; without it, the client talks to the root workspace
 * endpoints (list/open/add) and the legacy active-workspace routes.
 */
export class TrackerClient {
  readonly base: string;
  readonly workspaceId: string | null;

  constructor(base = '', workspaceId: string | null = null) {
    this.base = base.replace(/\/+$/, '');
    this.workspaceId = workspaceId;
  }

  private get apiRoot(): string {
    return this.workspaceId ? `/api/workspaces/${encodeURIComponent(this.workspaceId)}` : '/api';
  }

  get eventsUrl(): string {
    return this.workspaceId ? `${this.base}${this.apiRoot}/events` : `${this.base}/events`;
  }

  attachmentUrl(taskId: number, name: string): string {
    return `${this.base}${this.apiRoot}/tasks/${taskId}/attachments/${encodeURIComponent(name)}`;
  }

  private async raw<T>(method: string, fullPath: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.base}${fullPath}`, {
        method,
        headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(0, 'NETWORK', 'Нет соединения с сервером трекера');
    }
    if (!response.ok) throw await parseError(response);
    const text = await response.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new ApiError(response.status, 'BAD_RESPONSE', 'Некорректный ответ сервера');
    }
  }

  private request<T>(method: string, path: string, body?: unknown): Promise<T> {
    return this.raw<T>(method, `${this.apiRoot}${path}`, body);
  }

  // ── root / workspace endpoints ───────────────────────────────────────────
  async health(): Promise<{ ok: boolean }> {
    return this.raw('GET', '/api/health');
  }

  async listWorkspaces(): Promise<WorkspaceListResponse> {
    return this.raw('GET', '/api/workspaces');
  }

  async openWorkspace(id: string): Promise<WorkspaceListResponse> {
    return this.raw('POST', `/api/workspaces/${encodeURIComponent(id)}/open`);
  }

  async addWorkspace(input: {
    projectDir: string;
    name?: string;
  }): Promise<WorkspaceListResponse & { created: boolean; workspace: WorkspaceInfo }> {
    return this.raw('POST', '/api/workspaces', input);
  }

  async removeWorkspace(id: string): Promise<WorkspaceListResponse> {
    return this.raw('DELETE', `/api/workspaces/${encodeURIComponent(id)}`);
  }

  async dshWorkspaces(): Promise<{ available: DshWorkspaceSuggestion[] }> {
    return this.raw('GET', '/api/dsh/workspaces');
  }

  // ── workspace-scoped data ────────────────────────────────────────────────
  async listTasks(filter: TaskFilter = {}): Promise<TaskListResult> {
    const params = new URLSearchParams();
    if (filter.status) params.set('status', filter.status);
    if (filter.tag) params.set('tag', filter.tag);
    if (filter.aiAllowed !== undefined) params.set('ai_allowed', String(filter.aiAllowed));
    if (filter.search) params.set('search', filter.search);
    const qs = params.toString();
    return this.request('GET', `/tasks${qs ? `?${qs}` : ''}`);
  }

  async getTask(id: number): Promise<TaskView> {
    const result = await this.request<{ task: TaskView }>('GET', `/tasks/${id}`);
    return result.task;
  }

  async createTask(input: Partial<CreateTaskHumanInput> & { title: string }): Promise<TaskView> {
    const result = await this.request<{ task: TaskView }>('POST', '/tasks', input);
    return result.task;
  }

  async updateTask(id: number, patch: UpdateTaskHumanInput): Promise<TaskView> {
    const result = await this.request<{ task: TaskView }>('PATCH', `/tasks/${id}`, patch);
    return result.task;
  }

  async deleteTask(id: number): Promise<void> {
    await this.request('DELETE', `/tasks/${id}`);
  }

  async moveTask(id: number, input: MoveTaskHumanInput): Promise<TaskView> {
    const result = await this.request<{ task: TaskView }>('POST', `/tasks/${id}/move`, input);
    return result.task;
  }

  async addJournal(
    id: number,
    type: 'comment' | 'feedback' | 'answer',
    text: string,
  ): Promise<TaskView> {
    const result = await this.request<{ task: TaskView }>('POST', `/tasks/${id}/journal`, {
      type,
      text,
    });
    return result.task;
  }

  async deleteJournalEntry(id: number, index: number): Promise<TaskView> {
    const result = await this.request<{ task: TaskView }>(
      'DELETE',
      `/tasks/${id}/journal/${index}`,
    );
    return result.task;
  }

  async acceptTask(id: number): Promise<TaskView> {
    const result = await this.request<{ task: TaskView }>('POST', `/tasks/${id}/accept`);
    return result.task;
  }

  async returnTask(id: number, comment: string): Promise<TaskView> {
    const result = await this.request<{ task: TaskView }>('POST', `/tasks/${id}/return`, {
      comment,
    });
    return result.task;
  }

  async answerTask(id: number, answer: string): Promise<TaskView> {
    const result = await this.request<{ task: TaskView }>('POST', `/tasks/${id}/answer`, {
      answer,
    });
    return result.task;
  }

  async bulkAiAllowed(ids: number[], aiAllowed: boolean): Promise<{ tasks: TaskView[] }> {
    return this.request('POST', '/tasks/bulk-ai-allowed', { ids, ai_allowed: aiAllowed });
  }

  async uploadAttachment(
    id: number,
    file: File,
    caption?: string,
  ): Promise<{ attachment: Attachment; task: TaskView }> {
    const form = new FormData();
    form.append('file', file, file.name);
    if (caption && caption.trim() !== '') form.append('caption', caption.trim());
    let response: Response;
    try {
      response = await fetch(`${this.base}${this.apiRoot}/tasks/${id}/attachments`, {
        method: 'POST',
        body: form,
      });
    } catch {
      throw new ApiError(0, 'NETWORK', 'Нет соединения с сервером трекера');
    }
    if (!response.ok) throw await parseError(response);
    return (await response.json()) as { attachment: Attachment; task: TaskView };
  }
}

export type { InvalidTaskFile, TaskView };
