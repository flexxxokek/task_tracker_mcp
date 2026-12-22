import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { TaskView } from '@task-tracker/shared';
import {
  BATCH_HANDOFF_PROMPT_KEY,
  BUILTIN_PRESETS,
  DEFAULT_BATCH_HANDOFF_PROMPT,
  HANDOFF_PRESET_KEY,
  initialBatchHandoffTemplate,
  readStoredSetting,
  renderBatchHandoffPrompt,
  writeStoredSetting,
} from './handoff';
import { Icon } from './ui';

export interface BatchHandoffDialogProps {
  workspaceId: string;
  workspaceName: string;
  workspacePath: string;
  /** AI-visible tasks in todo, already ordered for the agent. */
  tasks: TaskView[];
  /** Todo tasks hidden from AI (ai_allowed = false); they are not handed over. */
  hiddenCount: number;
  onClose: () => void;
  onHand: (input: { prompt: string; agentPreset?: string }) => Promise<void>;
}

/** Dialog that hands every AI-visible task in Todo to one new agent session. */
export function BatchHandoffDialog({
  workspaceId,
  workspaceName,
  workspacePath,
  tasks,
  hiddenCount,
  onClose,
  onHand,
}: BatchHandoffDialogProps): ReactNode {
  const [template, setTemplate] = useState<string>(initialBatchHandoffTemplate);
  const [preset, setPreset] = useState<string>(() => readStoredSetting(HANDOFF_PRESET_KEY) ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      if (!busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const rendered = useMemo(
    () =>
      renderBatchHandoffPrompt(template, {
        workspaceId,
        workspaceName,
        tasks,
      }),
    [template, workspaceId, workspaceName, tasks],
  );

  const submit = async (): Promise<void> => {
    const prompt = rendered.trim();
    if (prompt === '') {
      setError('Промпт не может быть пустым.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      writeStoredSetting(BATCH_HANDOFF_PROMPT_KEY, template);
      writeStoredSetting(HANDOFF_PRESET_KEY, preset.trim());
      await onHand({
        prompt,
        ...(preset.trim() !== '' ? { agentPreset: preset.trim() } : {}),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="tt-overlay tt-handoff-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="tt-modal tt-handoff-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Отдать агенту все задачи из Todo"
      >
        <div className="tt-modal-head">
          <div className="tt-modal-title-wrap">
            <div className="tt-modal-title">Отдать агенту все задачи из Todo ({tasks.length})</div>
            <div className="tt-modal-subtitle">
              Workspace «{workspaceName}» · {workspacePath}
            </div>
          </div>
          <button
            type="button"
            className="tt-icon-btn"
            onClick={onClose}
            aria-label="Закрыть окно отдачи всех задач"
            disabled={busy}
          >
            <Icon name="close" size={18} />
          </button>
        </div>
        <div className="tt-modal-body">
          {error && <div className="tt-banner tt-banner-error">{error}</div>}
          <div className="tt-banner tt-banner-info">
            <Icon name="robot" size={15} />
            <span>
              Откроется новая сессия DeepSeek Harness в workspace «{workspaceName}». В поле ввода
              появится промпт со списком задач — его можно отредактировать и отправить. Агент берёт
              задачи по очереди через claim_task и после каждой вызывает submit_for_review; если
              нужен ответ человека — block_task, после чего переходит к следующей задаче.
            </span>
          </div>
          {hiddenCount > 0 && (
            <div className="tt-small tt-muted" data-testid="batch-handoff-hidden-note">
              Скрыто от ИИ задач в Todo: {hiddenCount} — они не войдут в передачу.
            </div>
          )}
          <div className="tt-field">
            <label htmlFor="tt-batch-handoff-template">
              Шаблон промпта (плейсхолдеры: {'{{workspace}}'}, {'{{workspaceName}}'}, {'{{count}}'},{' '}
              {'{{tasks}}'})
            </label>
            <textarea
              id="tt-batch-handoff-template"
              className="tt-textarea tt-handoff-template"
              value={template}
              onChange={(event) => setTemplate(event.target.value)}
            />
          </div>
          <div className="tt-field">
            <span className="tt-field-label">Предпросмотр промпта</span>
            <div className="tt-handoff-preview" data-testid="batch-handoff-preview">
              {rendered}
            </div>
          </div>
          <div className="tt-field">
            <label htmlFor="tt-batch-handoff-preset">Пресет агента (необязательно)</label>
            <input
              id="tt-batch-handoff-preset"
              className="tt-input"
              list="tt-batch-handoff-preset-list"
              placeholder="по умолчанию"
              value={preset}
              onChange={(event) => setPreset(event.target.value)}
            />
            <datalist id="tt-batch-handoff-preset-list">
              {BUILTIN_PRESETS.map((item) => (
                <option key={item} value={item} />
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
              onClick={() => setTemplate(DEFAULT_BATCH_HANDOFF_PROMPT)}
              disabled={busy}
            >
              Сбросить шаблон
            </button>
          </div>
        </div>
        <div className="tt-modal-foot">
          <button type="button" className="tt-btn" onClick={onClose} disabled={busy}>
            Отмена
          </button>
          <button
            type="button"
            className="tt-btn tt-btn-primary"
            onClick={() => void submit()}
            disabled={busy || rendered.trim() === ''}
          >
            <Icon name="robot" size={15} />
            {busy ? 'Создание сессии…' : 'Открыть сессию'}
          </button>
        </div>
      </div>
    </div>
  );
}
