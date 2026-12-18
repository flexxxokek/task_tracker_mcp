import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ACTOR_LABELS,
  compactToolHints,
  computeResolvedHints,
  formatBytes,
  normalizeToolHints,
  TOOL_MODES,
  type Criterion,
  type TaskView,
  type ToolHintEntry,
  type ToolMode,
  type UpdateTaskHumanInput,
} from '@task-tracker/shared';
import type { ToolsOverview } from './data';
import {
  formatDate,
  journalTypeLabel,
  parseLines,
  parseTagsInput,
  PRIORITIES,
  priorityLabel,
  STATUSES,
  statusLabel,
  toolModeLabel,
  TOOL_MODE_LABELS,
  type Status,
} from './format';
import { Markdown } from './Markdown';
import { Icon, Lightbox } from './ui';

export interface TaskModalProps {
  task: TaskView;
  tools: ToolsOverview | null;
  attachmentUrl: (taskId: number, name: string) => string;
  onClose: () => void;
  onUpdate: (id: number, patch: UpdateTaskHumanInput) => Promise<boolean>;
  onMove: (id: number, status: Status) => Promise<boolean>;
  onDelete: (id: number) => Promise<boolean>;
  onJournal: (
    id: number,
    type: 'comment' | 'feedback' | 'answer',
    text: string,
  ) => Promise<boolean>;
  onAccept: (id: number) => Promise<boolean>;
  onReturn: (id: number, comment: string) => Promise<boolean>;
  onAnswer: (id: number, answer: string) => Promise<boolean>;
  onUpload: (id: number, file: File) => Promise<boolean>;
  /** DSH integration: show the "hand to agent" action and open a harness session. */
  handoff?: TaskModalHandoff;
}

export interface TaskModalHandoff {
  workspaceId: string;
  workspaceName: string;
  workspacePath: string;
  /** Reason why the action is unavailable (null = the task can be handed over). */
  blockedReason: string | null;
  onHand: (input: { prompt: string; agentPreset?: string }) => Promise<void>;
}

export const DEFAULT_HANDOFF_PROMPT = `Начинай (workspace: {{workspace}}, задача: #{{taskId}}).
Задача #{{taskId}} «{{title}}». Возьми именно её через claim_task(id={{taskId}}, workspace="{{workspace}}") и выполни по инструкциям трекера из AGENTS.md. Не переводи задачу в done — по завершении приложи результат и вызови submit_for_review.`;

const HANDOFF_PROMPT_KEY = 'tt-handoff-prompt-template';
const HANDOFF_PRESET_KEY = 'tt-handoff-agent-preset';
const BUILTIN_PRESETS = ['standard', 'chat', 'ptc', 'minimal', 'cordis'];

function readStoredSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStoredSetting(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage can be unavailable in sandboxed frames
  }
}

/** Replace the supported {{placeholders}} in a handoff prompt template. */
export function renderHandoffPrompt(
  template: string,
  vars: { workspaceId: string; workspaceName: string; taskId: number; title: string },
): string {
  const values: Record<string, string> = {
    workspace: vars.workspaceId,
    workspaceName: vars.workspaceName,
    taskId: String(vars.taskId),
    title: vars.title,
  };
  return template.replace(
    /\{\{\s*(workspace|workspaceName|taskId|title)\s*\}\}/g,
    (match, name: string) => values[name] ?? match,
  );
}

function hintMode(hints: Record<string, ToolHintEntry>, name: string): ToolMode | '' {
  const entry = hints[name];
  if (!entry) return '';
  return typeof entry === 'string' ? entry : entry.mode;
}

function hintRequired(hints: Record<string, ToolHintEntry>, name: string): boolean {
  const entry = hints[name];
  return typeof entry === 'object' && entry !== null ? entry.required === true : false;
}

function withHintMode(
  hints: Record<string, ToolHintEntry>,
  name: string,
  mode: ToolMode | '',
): Record<string, ToolHintEntry> {
  const next = { ...hints };
  if (mode === '') {
    delete next[name];
    return next;
  }
  const required = mode === 'recommend' && hintRequired(hints, name);
  next[name] = required ? { mode, required: true } : mode;
  return next;
}

function withHintRequired(
  hints: Record<string, ToolHintEntry>,
  name: string,
  required: boolean,
): Record<string, ToolHintEntry> {
  const mode = hintMode(hints, name);
  if (mode === '' || mode !== 'recommend') return hints;
  const next = { ...hints };
  next[name] = required ? { mode, required: true } : mode;
  return next;
}

export function TaskModal(props: TaskModalProps): ReactNode {
  const { task, tools, attachmentUrl, onClose, handoff } = props;

  // ── drafts (reset only when another task is opened) ──────────────────────
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(task.description);
  const [priority, setPriority] = useState(task.priority);
  const [tagsInput, setTagsInput] = useState(task.tags.join(', '));
  const [refsInput, setRefsInput] = useState(task.godot_refs.join('\n'));
  const [criteria, setCriteria] = useState<Criterion[]>(task.criteria);
  const [hints, setHints] = useState<Record<string, ToolHintEntry>>(task.tool_hints);
  const [hintNote, setHintNote] = useState(task.tool_hint_note);
  const [newCriterion, setNewCriterion] = useState('');
  const [descriptionPreview, setDescriptionPreview] = useState<'edit' | 'preview'>('edit');
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  // journal / review / answer forms
  const [journalType, setJournalType] = useState<'comment' | 'feedback' | 'answer'>('comment');
  const [journalText, setJournalText] = useState('');
  const [returnComment, setReturnComment] = useState('');
  const [answerText, setAnswerText] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ url: string; caption?: string } | null>(null);
  // handoff dialog ("Отдать агенту")
  const [handoffOpen, setHandoffOpen] = useState(false);
  const [handoffTemplate, setHandoffTemplate] = useState<string>(
    () => readStoredSetting(HANDOFF_PROMPT_KEY) ?? DEFAULT_HANDOFF_PROMPT,
  );
  const [handoffPreset, setHandoffPreset] = useState<string>(
    () => readStoredSetting(HANDOFF_PRESET_KEY) ?? '',
  );
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [handoffError, setHandoffError] = useState<string | null>(null);

  const taskId = task.id;
  useEffect(() => {
    setTitle(task.title);
    setDescription(task.description);
    setPriority(task.priority);
    setTagsInput(task.tags.join(', '));
    setRefsInput(task.godot_refs.join('\n'));
    setCriteria(task.criteria);
    setHints(task.tool_hints);
    setHintNote(task.tool_hint_note);
    setDescriptionPreview('edit');
    setLocalError(null);
    setJournalText('');
    setReturnComment('');
    setAnswerText('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [taskId]);

  // keep criteria in sync with live updates from the agent (SSE refresh)
  useEffect(() => {
    setCriteria((previous) =>
      JSON.stringify(previous) === JSON.stringify(task.criteria) ? previous : task.criteria,
    );
  }, [task.criteria]);

  const dirty =
    title !== task.title ||
    description !== task.description ||
    priority !== task.priority ||
    tagsInput !== task.tags.join(', ') ||
    refsInput !== task.godot_refs.join('\n') ||
    JSON.stringify(hints) !== JSON.stringify(task.tool_hints) ||
    hintNote !== task.tool_hint_note;

  const requestClose = (): void => {
    if (dirty && !window.confirm('Есть несохранённые изменения. Закрыть без сохранения?')) return;
    onClose();
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || lightbox) return;
      if (handoffOpen) {
        event.stopPropagation();
        if (!handoffBusy) setHandoffOpen(false);
        return;
      }
      event.stopPropagation();
      if (!dirty || window.confirm('Есть несохранённые изменения. Закрыть без сохранения?')) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dirty, lightbox, onClose, handoffOpen, handoffBusy]);

  const handoffRendered = useMemo(() => {
    if (!handoff) return '';
    return renderHandoffPrompt(handoffTemplate, {
      workspaceId: handoff.workspaceId,
      workspaceName: handoff.workspaceName,
      taskId: task.id,
      title: task.title,
    });
  }, [handoff, handoffTemplate, task.id, task.title]);

  const submitHandoff = async (): Promise<void> => {
    if (!handoff) return;
    const prompt = handoffRendered.trim();
    if (prompt === '') {
      setHandoffError('Промпт не может быть пустым.');
      return;
    }
    setHandoffBusy(true);
    setHandoffError(null);
    try {
      writeStoredSetting(HANDOFF_PROMPT_KEY, handoffTemplate);
      writeStoredSetting(HANDOFF_PRESET_KEY, handoffPreset.trim());
      await handoff.onHand({
        prompt,
        ...(handoffPreset.trim() !== '' ? { agentPreset: handoffPreset.trim() } : {}),
      });
      setHandoffOpen(false);
    } catch (error) {
      setHandoffError(error instanceof Error ? error.message : String(error));
    } finally {
      setHandoffBusy(false);
    }
  };

  const snapshotNames = useMemo(
    () => tools?.snapshot?.items.map((item) => item.name) ?? [],
    [tools],
  );
  const toolNames = useMemo(() => {
    const names = new Set<string>([
      ...snapshotNames,
      ...Object.keys(tools?.config.tools ?? {}),
      ...Object.keys(task.tool_hints ?? {}),
      ...Object.keys(hints ?? {}),
    ]);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [snapshotNames, tools, task.tool_hints, hints]);
  const snapshotByName = useMemo(() => {
    const map = new Map<string, { type: string; status: string; description: string }>();
    for (const item of tools?.snapshot?.items ?? []) {
      map.set(item.name, {
        type: item.type,
        status: item.status,
        description: item.description,
      });
    }
    return map;
  }, [tools]);
  const resolvedHints = useMemo(() => {
    const map = new Map<string, { mode: ToolMode; note: string; source: string }>();
    const config = tools?.config ?? { tools: {}, tag_rules: {} };
    const live = computeResolvedHints(config, {
      tags: parseTagsInput(tagsInput),
      tool_hints: hints,
      tool_hint_note: hintNote,
    });
    for (const hint of live) {
      map.set(hint.name, { mode: hint.mode, note: hint.note, source: hint.source });
    }
    return map;
  }, [tools, tagsInput, hints, hintNote]);

  const lastQuestion = useMemo(() => {
    for (let i = task.journal.length - 1; i >= 0; i -= 1) {
      if (task.journal[i].type === 'question') return task.journal[i];
    }
    return null;
  }, [task.journal]);

  // ── actions ──────────────────────────────────────────────────────────────
  const saveMain = async (): Promise<void> => {
    if (title.trim() === '') {
      setLocalError('Заголовок не может быть пустым.');
      return;
    }
    setLocalError(null);
    setSaving(true);
    try {
      const ok = await props.onUpdate(taskId, {
        title: title.trim(),
        description,
        priority,
        tags: parseTagsInput(tagsInput),
        godot_refs: parseLines(refsInput),
        criteria: criteria
          .map((c) => ({ text: c.text.trim(), checked: c.checked }))
          .filter((c) => c.text !== ''),
        tool_hints: compactToolHints(normalizeToolHints(hints)),
        tool_hint_note: hintNote,
      });
      if (!ok) setLocalError('Не удалось сохранить изменения.');
    } finally {
      setSaving(false);
    }
  };

  const persistCriteria = async (next: Criterion[]): Promise<void> => {
    setCriteria(next);
    await props.onUpdate(taskId, {
      criteria: next
        .map((c) => ({ text: c.text.trim(), checked: c.checked }))
        .filter((c) => c.text !== ''),
    });
  };

  const addCriterion = async (): Promise<void> => {
    const text = newCriterion.trim();
    if (!text) return;
    setNewCriterion('');
    await persistCriteria([...criteria, { text, checked: false }]);
  };

  const setCriterionText = (index: number, text: string): void => {
    setCriteria(criteria.map((c, i) => (i === index ? { ...c, text } : c)));
  };

  const saveCriteriaText = async (): Promise<void> => {
    await props.onUpdate(taskId, {
      criteria: criteria
        .map((c) => ({ text: c.text.trim(), checked: c.checked }))
        .filter((c) => c.text !== ''),
    });
  };

  const runAction = async (name: string, fn: () => Promise<boolean>): Promise<boolean> => {
    setBusyAction(name);
    try {
      return await fn();
    } finally {
      setBusyAction(null);
    }
  };

  const submitJournal = async (): Promise<void> => {
    const text = journalText.trim();
    if (!text) return;
    const ok = await runAction('journal', () => props.onJournal(taskId, journalType, text));
    if (ok) setJournalText('');
  };

  const uploadFile = async (file: File | null): Promise<void> => {
    if (!file) return;
    await runAction('upload', () => props.onUpload(taskId, file));
  };

  const deleteTask = async (): Promise<void> => {
    if (
      !window.confirm(`Удалить задачу #${task.id} «${task.title}»? Это действие нельзя отменить.`)
    )
      return;
    const ok = await runAction('delete', () => props.onDelete(taskId));
    if (ok) onClose();
  };

  const aiLabel = task.ai_allowed ? 'AI' : 'человек';

  return (
    <div
      className="tt-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        className="tt-modal tt-modal-wide"
        role="dialog"
        aria-modal="true"
        aria-label={`Задача #${task.id}`}
      >
        <div className="tt-modal-head">
          <div className="tt-modal-title-wrap">
            <div className="tt-task-head">
              <span className="tt-task-id">#{task.id}</span>
              <input
                className="tt-input tt-task-title-input"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                aria-label="Заголовок задачи"
              />
            </div>
            <div className="tt-modal-subtitle">
              Создано: {ACTOR_LABELS[task.created_by]} · {formatDate(task.created_at)} · обновлено{' '}
              {formatDate(task.updated_at)} · {task.fileName} · {task.folder}
            </div>
          </div>
          <button type="button" className="tt-icon-btn" onClick={requestClose} aria-label="Закрыть">
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="tt-modal-body">
          {localError && <div className="tt-banner tt-banner-error">{localError}</div>}
          {task.warnings.map((warning) => (
            <div key={warning} className="tt-banner tt-banner-warn">
              <Icon name="warning" size={15} />
              <span>{warning}</span>
            </div>
          ))}

          {handoff && (
            <div
              className={`tt-action-panel${handoff.blockedReason ? ' tt-action-panel-muted' : ''}`}
            >
              <div className="tt-section-title">
                <Icon name="robot" size={15} />
                Передать задачу агенту
              </div>
              <div className="tt-action-row">
                <button
                  type="button"
                  className="tt-btn tt-btn-primary tt-handoff-button"
                  disabled={handoff.blockedReason !== null}
                  title={
                    handoff.blockedReason ?? 'Открыть новую сессию DeepSeek Harness с этой задачей'
                  }
                  onClick={() => {
                    setHandoffError(null);
                    setHandoffOpen(true);
                  }}
                >
                  <Icon name="robot" size={15} />
                  Отдать агенту
                </button>
                <span className="tt-small tt-muted tt-handoff-hint">
                  {handoff.blockedReason ??
                    `Откроет новую сессию DeepSeek Harness в workspace «${handoff.workspaceName}» и подставит задачу в поле ввода.`}
                </span>
              </div>
            </div>
          )}

          {/* status + priority + AI + tags */}
          <div className="tt-field-row">
            <div className="tt-field" style={{ flex: '0 0 170px' }}>
              <label htmlFor="tt-status-select">Статус</label>
              <select
                id="tt-status-select"
                className="tt-select"
                value={task.status}
                disabled={busyAction !== null}
                onChange={(event) => {
                  const status = event.target.value as Status;
                  void runAction('status', () => props.onMove(taskId, status));
                }}
              >
                {STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {statusLabel(status)}
                  </option>
                ))}
              </select>
            </div>
            <div className="tt-field" style={{ flex: '0 0 160px' }}>
              <label htmlFor="tt-priority-select">Приоритет</label>
              <select
                id="tt-priority-select"
                className="tt-select"
                value={priority}
                onChange={(event) => setPriority(event.target.value as TaskView['priority'])}
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {priorityLabel(p)}
                  </option>
                ))}
              </select>
            </div>
            <div className="tt-field tt-field-grow">
              <span className="tt-field-label">Может выполнять ИИ</span>
              <label className={`tt-switch${task.ai_allowed ? ' tt-switch-on' : ''}`}>
                <input
                  type="checkbox"
                  checked={task.ai_allowed}
                  style={{ position: 'absolute', opacity: 0, pointerEvents: 'none' }}
                  onChange={(event) => {
                    void runAction('ai', () =>
                      props.onUpdate(taskId, { ai_allowed: event.target.checked }),
                    );
                  }}
                />
                <span className="tt-switch-track" aria-hidden="true" />
                <span>{task.ai_allowed ? 'Доступна агенту' : 'Только для человека'}</span>
              </label>
            </div>
          </div>

          <div className="tt-field-row">
            <div className="tt-field tt-field-grow">
              <label htmlFor="tt-tags-input">Теги (через запятую)</label>
              <input
                id="tt-tags-input"
                className="tt-input"
                value={tagsInput}
                placeholder="gameplay, ui"
                onChange={(event) => setTagsInput(event.target.value)}
              />
            </div>
            <div className="tt-field" style={{ flex: '2 1 320px' }}>
              <label htmlFor="tt-refs-input">godot_refs (по одному на строку)</label>
              <textarea
                id="tt-refs-input"
                className="tt-textarea"
                style={{ minHeight: 38 }}
                rows={1}
                value={refsInput}
                placeholder="res://enemies/patrol.gd"
                onChange={(event) => setRefsInput(event.target.value)}
              />
            </div>
          </div>

          <div className="tt-draft-bar">
            <button
              type="button"
              className="tt-btn tt-btn-primary"
              disabled={saving || !dirty}
              onClick={() => void saveMain()}
            >
              <Icon name="check" size={15} />
              {saving ? 'Сохранение…' : 'Сохранить'}
            </button>
            {dirty && (
              <span className="tt-small tt-muted">
                <span className="tt-dirty-dot" />
                Есть несохранённые изменения
              </span>
            )}
          </div>

          {/* description */}
          <div className="tt-section">
            <div className="tt-section-title">
              Описание
              <div className="tt-preview-toggle">
                <button
                  type="button"
                  className={descriptionPreview === 'edit' ? 'tt-active' : ''}
                  onClick={() => setDescriptionPreview('edit')}
                >
                  Редактор
                </button>
                <button
                  type="button"
                  className={descriptionPreview === 'preview' ? 'tt-active' : ''}
                  onClick={() => setDescriptionPreview('preview')}
                >
                  Предпросмотр
                </button>
              </div>
            </div>
            {descriptionPreview === 'edit' ? (
              <textarea
                className="tt-textarea"
                style={{ minHeight: 130 }}
                value={description}
                placeholder="Свободный markdown…"
                onChange={(event) => setDescription(event.target.value)}
              />
            ) : (
              <div className="tt-journal-entry">
                {description.trim() ? (
                  <Markdown text={description} />
                ) : (
                  <span className="tt-muted">Описание пустое.</span>
                )}
              </div>
            )}
          </div>

          {/* criteria */}
          <div className="tt-section">
            <div className="tt-section-title">
              Критерии готовности
              <span className="tt-muted tt-small">
                {criteria.filter((c) => c.checked).length}/{criteria.length}
              </span>
            </div>
            <div className="tt-criteria">
              {criteria.map((criterion, index) => (
                <div
                  key={index}
                  className={`tt-criterion${criterion.checked ? ' tt-criterion-checked' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={criterion.checked}
                    aria-label={`Критерий ${index + 1}`}
                    onChange={(event) => {
                      const next = criteria.map((c, i) =>
                        i === index ? { ...c, checked: event.target.checked } : c,
                      );
                      void persistCriteria(next);
                    }}
                  />
                  <input
                    className="tt-criterion-text"
                    value={criterion.text}
                    onChange={(event) => setCriterionText(index, event.target.value)}
                    onBlur={() => {
                      if (criterion.text.trim() !== '') void saveCriteriaText();
                    }}
                  />
                  <button
                    type="button"
                    className="tt-icon-btn"
                    title="Удалить критерий"
                    onClick={() => void persistCriteria(criteria.filter((_, i) => i !== index))}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              ))}
            </div>
            <div className="tt-criterion-add">
              <input
                className="tt-input"
                value={newCriterion}
                placeholder="Новый критерий…"
                onChange={(event) => setNewCriterion(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void addCriterion();
                  }
                }}
              />
              <button
                type="button"
                className="tt-btn tt-btn-sm"
                disabled={newCriterion.trim() === ''}
                onClick={() => void addCriterion()}
              >
                <Icon name="plus" size={14} />
                Добавить
              </button>
            </div>
          </div>

          {/* review / blocked action panels */}
          {task.status === 'review' && (
            <div className="tt-action-panel">
              <div className="tt-section-title">Задача на проверке</div>
              <div className="tt-action-row">
                <button
                  type="button"
                  className="tt-btn tt-btn-primary"
                  disabled={busyAction !== null}
                  onClick={() => void runAction('accept', () => props.onAccept(taskId))}
                >
                  <Icon name="check" size={15} />
                  Принять
                </button>
                <span className="tt-small tt-muted">Принятие переведёт задачу в Done.</span>
              </div>
              <div className="tt-action-row">
                <textarea
                  className="tt-textarea"
                  placeholder="Комментарий для агента (обязателен при возврате)…"
                  value={returnComment}
                  onChange={(event) => setReturnComment(event.target.value)}
                />
                <button
                  type="button"
                  className="tt-btn tt-btn-danger"
                  disabled={returnComment.trim() === '' || busyAction !== null}
                  onClick={() =>
                    void runAction('return', () =>
                      props.onReturn(taskId, returnComment.trim()),
                    ).then((ok) => {
                      if (ok) setReturnComment('');
                    })
                  }
                >
                  <Icon name="arrow-left" size={15} />
                  Вернуть с комментарием
                </button>
              </div>
            </div>
          )}
          {task.status === 'blocked' && (
            <div className="tt-action-panel tt-action-panel-warn">
              <div className="tt-section-title">Агент ждёт ответа</div>
              {lastQuestion ? (
                <div className="tt-journal-entry tt-journal-entry-question">
                  <div className="tt-journal-head">
                    <span>{formatDate(lastQuestion.time)}</span>
                    <span>· {ACTOR_LABELS[lastQuestion.actor]}</span>
                    <span className="tt-journal-type">{journalTypeLabel(lastQuestion.type)}</span>
                  </div>
                  <div className="tt-journal-text">
                    <Markdown text={lastQuestion.text} />
                  </div>
                </div>
              ) : (
                <div className="tt-small tt-muted">Вопрос в журнале не найден.</div>
              )}
              <div className="tt-action-row">
                <textarea
                  className="tt-textarea"
                  placeholder="Ответ агенту…"
                  value={answerText}
                  onChange={(event) => setAnswerText(event.target.value)}
                />
                <button
                  type="button"
                  className="tt-btn tt-btn-primary"
                  disabled={answerText.trim() === '' || busyAction !== null}
                  onClick={() =>
                    void runAction('answer', () => props.onAnswer(taskId, answerText.trim())).then(
                      (ok) => {
                        if (ok) setAnswerText('');
                      },
                    )
                  }
                >
                  Ответить и вернуть в Todo
                </button>
              </div>
            </div>
          )}

          {/* tool hints */}
          <div className="tt-section">
            <div className="tt-section-title">
              Подсказки по инструментам
              {tools?.snapshot_stale && (
                <span className="tt-pill tt-pill-stale">снимок устарел</span>
              )}
              {!tools?.snapshot && <span className="tt-pill">снимка нет</span>}
            </div>
            <div className="tt-small tt-muted">
              Слои: проектные настройки → правила по тегам → эта карточка. Карточка перекрывает
              остальные.
            </div>
            {toolNames.length === 0 && (
              <div className="tt-small tt-muted">
                Инструментов пока нет: снимок не заполнен, пометок нет.
              </div>
            )}
            <div className="tt-hints">
              {toolNames.map((name) => {
                const mode = hintMode(hints, name);
                const required = hintRequired(hints, name);
                const snap = snapshotByName.get(name);
                const projectTool = tools?.config.tools[name];
                const resolved = resolvedHints.get(name);
                const current = resolved ? resolved.mode : projectTool?.mode;
                return (
                  <div key={name} className="tt-hint-row">
                    <div>
                      <div className="tt-hint-name">{name}</div>
                      <span className="tt-hint-sub">
                        {snap
                          ? `${snap.type === 'mcp' ? 'MCP' : 'скил'} · ${snap.status === 'available' ? 'доступен' : 'недоступен'}${snap.description ? ` · ${snap.description}` : ''}`
                          : 'нет в снимке'}
                      </span>
                      {projectTool?.note && (
                        <span className="tt-hint-sub">Заметка проекта: {projectTool.note}</span>
                      )}
                    </div>
                    <div className="tt-hint-mode-cell">
                      <select
                        className="tt-select tt-input-sm"
                        aria-label={`Режим для ${name}`}
                        value={mode}
                        onChange={(event) =>
                          setHints(withHintMode(hints, name, event.target.value as ToolMode | ''))
                        }
                      >
                        <option value="">
                          по умолчанию{current ? ` (${toolModeLabel(current)})` : ''}
                        </option>
                        {TOOL_MODES.map((m) => (
                          <option key={m} value={m}>
                            {TOOL_MODE_LABELS[m]}
                          </option>
                        ))}
                      </select>
                      {mode === 'recommend' && (
                        <label className="tt-hint-required">
                          <input
                            type="checkbox"
                            checked={required}
                            onChange={(event) =>
                              setHints(withHintRequired(hints, name, event.target.checked))
                            }
                          />
                          обязательно
                        </label>
                      )}
                    </div>
                    <div className="tt-hint-current">
                      {resolved
                        ? `Итог: ${toolModeLabel(resolved.mode)}${resolved.source === 'tag' ? ' (по тегу)' : resolved.source === 'project' ? ' (проект)' : resolved.source === 'card' ? ' (карточка)' : ''}`
                        : 'Режим не задан'}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="tt-field">
              <label htmlFor="tt-hint-note">Заметка к задаче по инструментам</label>
              <textarea
                id="tt-hint-note"
                className="tt-textarea"
                style={{ minHeight: 54 }}
                value={hintNote}
                placeholder="Например: проверь результат скриншотом сцены."
                onChange={(event) => setHintNote(event.target.value)}
              />
            </div>
          </div>

          {/* attachments */}
          <div className="tt-section">
            <div className="tt-section-title">
              Вложения
              <span className="tt-muted tt-small">{task.attachments.length}</span>
            </div>
            {task.attachments.length === 0 ? (
              <div className="tt-small tt-muted">Вложений нет.</div>
            ) : (
              <div className="tt-attachments">
                {task.attachments.map((attachment) => {
                  const url = attachmentUrl(task.id, attachment.name);
                  if (attachment.kind === 'image') {
                    return (
                      <button
                        key={attachment.name}
                        type="button"
                        className="tt-attachment-thumb"
                        title={`${attachment.name} · ${formatBytes(attachment.size)}`}
                        onClick={() =>
                          setLightbox({ url, caption: attachment.caption ?? attachment.name })
                        }
                      >
                        <img src={url} alt={attachment.caption ?? attachment.name} loading="lazy" />
                        <span>{attachment.caption ?? attachment.name}</span>
                      </button>
                    );
                  }
                  return (
                    <a
                      key={attachment.name}
                      className="tt-attachment-file"
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      title={`${attachment.name} · ${formatBytes(attachment.size)}`}
                    >
                      <Icon name="paperclip" size={13} />
                      {attachment.caption ?? attachment.name}
                    </a>
                  );
                })}
              </div>
            )}
            <label className="tt-upload">
              <Icon name="plus" size={14} />
              Прикрепить файл:
              <input
                type="file"
                accept=".png,.jpg,.jpeg,.gif,.webp,.txt,.md,.log,.csv,.json,.pdf"
                disabled={busyAction !== null}
                onChange={(event) => {
                  const file = event.target.files?.[0] ?? null;
                  event.target.value = '';
                  void uploadFile(file);
                }}
              />
            </label>
            <div className="tt-small tt-muted">
              Допустимы изображения, текст, json и pdf; лимит размера задаётся настройкой трекера.
            </div>
          </div>

          {/* journal */}
          <div className="tt-section">
            <div className="tt-section-title">
              Журнал
              <span className="tt-muted tt-small">{task.journal.length}</span>
            </div>
            {task.journal.length === 0 ? (
              <div className="tt-small tt-muted">Записей пока нет.</div>
            ) : (
              <div className="tt-journal">
                {task.journal.map((entry, index) => (
                  <div
                    key={`${entry.time}-${index}`}
                    className={`tt-journal-entry tt-journal-entry-${entry.type === 'feedback' ? 'feedback' : entry.type === 'answer' ? 'answer' : entry.type === 'question' ? 'question' : entry.actor}`}
                  >
                    <div className="tt-journal-head">
                      <span>{formatDate(entry.time)}</span>
                      <span>· {ACTOR_LABELS[entry.actor]}</span>
                      <span className="tt-journal-type">{journalTypeLabel(entry.type)}</span>
                      {entry.tools_used.length > 0 && (
                        <span className="tt-journal-tools">
                          <span>инструменты:</span>
                          {entry.tools_used.map((tool) => (
                            <span key={tool} className="tt-journal-tool">
                              {tool}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                    {entry.text && (
                      <div className="tt-journal-text">
                        <Markdown text={entry.text} />
                      </div>
                    )}
                    {entry.attachments.length > 0 && (
                      <div className="tt-attachments" style={{ marginTop: 6 }}>
                        {entry.attachments.map((ref) => {
                          const name = ref.split('/').pop() ?? ref;
                          return (
                            <a
                              key={ref}
                              className="tt-attachment-file"
                              href={attachmentUrl(task.id, name)}
                              target="_blank"
                              rel="noreferrer"
                            >
                              <Icon name="paperclip" size={13} />
                              {name}
                            </a>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            <div className="tt-journal-form">
              <div className="tt-journal-form-row">
                <select
                  className="tt-select tt-input-sm"
                  aria-label="Тип записи"
                  value={journalType}
                  onChange={(event) =>
                    setJournalType(event.target.value as 'comment' | 'feedback' | 'answer')
                  }
                >
                  <option value="comment">Комментарий</option>
                  <option value="feedback">Возврат на доработку</option>
                  <option value="answer">Ответ</option>
                </select>
                <span className="tt-small tt-muted">Запись в журнал (append-only)</span>
              </div>
              <textarea
                className="tt-textarea"
                placeholder="Текст комментария…"
                value={journalText}
                onChange={(event) => setJournalText(event.target.value)}
              />
              <div className="tt-action-row">
                <button
                  type="button"
                  className="tt-btn tt-btn-primary"
                  disabled={journalText.trim() === '' || busyAction !== null}
                  onClick={() => void submitJournal()}
                >
                  <Icon name="send" size={14} />
                  Добавить запись
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="tt-modal-foot">
          <span className="tt-small tt-muted" style={{ marginRight: 'auto' }}>
            Задача #{task.id} · {aiLabel}
          </span>
          <button
            type="button"
            className="tt-btn tt-btn-primary"
            disabled={saving || !dirty}
            onClick={() => void saveMain()}
          >
            <Icon name="check" size={15} />
            {saving ? 'Сохранение…' : 'Сохранить'}
          </button>
          <button
            type="button"
            className="tt-btn tt-btn-danger"
            disabled={busyAction !== null}
            onClick={() => void deleteTask()}
          >
            <Icon name="trash" size={15} />
            Удалить задачу
          </button>
          <button type="button" className="tt-btn" onClick={requestClose}>
            Закрыть
          </button>
        </div>
      </div>
      {handoff && handoffOpen && (
        <div
          className="tt-overlay tt-handoff-overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !handoffBusy) setHandoffOpen(false);
          }}
        >
          <div
            className="tt-modal tt-handoff-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Отдать задачу агенту"
          >
            <div className="tt-modal-head">
              <div className="tt-modal-title-wrap">
                <div className="tt-modal-title">
                  Отдать агенту: #{task.id} «{task.title}»
                </div>
                <div className="tt-modal-subtitle">
                  Workspace «{handoff.workspaceName}» · {handoff.workspacePath}
                </div>
              </div>
              <button
                type="button"
                className="tt-icon-btn"
                onClick={() => setHandoffOpen(false)}
                aria-label="Закрыть окно отдачи"
                disabled={handoffBusy}
              >
                <Icon name="close" size={18} />
              </button>
            </div>
            <div className="tt-modal-body">
              {handoffError && <div className="tt-banner tt-banner-error">{handoffError}</div>}
              <div className="tt-banner tt-banner-info">
                <Icon name="robot" size={15} />
                <span>
                  Откроется новая сессия DeepSeek Harness в workspace «{handoff.workspaceName}».
                  Промпт появится в поле ввода — его можно отредактировать и отправить.
                </span>
              </div>
              <div className="tt-field">
                <label htmlFor="tt-handoff-template">
                  Шаблон промпта (плейсхолдеры: {'{{workspace}}'}, {'{{workspaceName}}'},{' '}
                  {'{{taskId}}'}, {'{{title}}'})
                </label>
                <textarea
                  id="tt-handoff-template"
                  className="tt-textarea tt-handoff-template"
                  value={handoffTemplate}
                  onChange={(event) => setHandoffTemplate(event.target.value)}
                />
              </div>
              <div className="tt-field">
                <span className="tt-field-label">Предпросмотр промпта</span>
                <div className="tt-handoff-preview" data-testid="handoff-preview">
                  {handoffRendered}
                </div>
              </div>
              <div className="tt-field">
                <label htmlFor="tt-handoff-preset">Пресет агента (необязательно)</label>
                <input
                  id="tt-handoff-preset"
                  className="tt-input"
                  list="tt-handoff-preset-list"
                  placeholder="по умолчанию"
                  value={handoffPreset}
                  onChange={(event) => setHandoffPreset(event.target.value)}
                />
                <datalist id="tt-handoff-preset-list">
                  {BUILTIN_PRESETS.map((preset) => (
                    <option key={preset} value={preset} />
                  ))}
                </datalist>
                <span className="tt-field-hint">
                  ID пресета из DeepSeek Harness; пусто — пресет по умолчанию. Встроенные: standard,
                  chat, ptc, minimal, cordis, но можно указать свой.
                </span>
              </div>
              <div className="tt-action-row">
                <button
                  type="button"
                  className="tt-btn tt-btn-ghost tt-btn-sm"
                  onClick={() => setHandoffTemplate(DEFAULT_HANDOFF_PROMPT)}
                  disabled={handoffBusy}
                >
                  Сбросить шаблон
                </button>
              </div>
            </div>
            <div className="tt-modal-foot">
              <button
                type="button"
                className="tt-btn"
                onClick={() => setHandoffOpen(false)}
                disabled={handoffBusy}
              >
                Отмена
              </button>
              <button
                type="button"
                className="tt-btn tt-btn-primary"
                onClick={() => void submitHandoff()}
                disabled={handoffBusy || handoffRendered.trim() === ''}
              >
                <Icon name="robot" size={15} />
                {handoffBusy ? 'Создание сессии…' : 'Открыть сессию'}
              </button>
            </div>
          </div>
        </div>
      )}
      {lightbox && (
        <Lightbox url={lightbox.url} caption={lightbox.caption} onClose={() => setLightbox(null)} />
      )}
    </div>
  );
}
