import { useState, type FormEvent, type ReactNode } from 'react';
import type { DshWorkspaceSuggestion, WorkspaceInfo, WorkspaceListResponse } from './data';
import { formatDateTime, relativeTime } from './format';
import { Icon } from './ui';

export interface WorkspaceChooserProps {
  data: WorkspaceListResponse;
  autoOpenLast: boolean;
  onToggleAutoOpen: (value: boolean) => void;
  onOpen: (id: string) => Promise<void>;
  onAdd: (input: { projectDir: string; name?: string }) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  dshSuggestions: DshWorkspaceSuggestion[];
}

function WorkspaceCard({
  workspace,
  busy,
  onOpen,
  onRemove,
}: {
  workspace: WorkspaceInfo;
  busy: boolean;
  onOpen: () => void;
  onRemove?: () => void;
}): ReactNode {
  const counts = workspace.counts;
  return (
    <div
      className={`tt-ws-card${workspace.active ? ' tt-ws-card-active' : ''}${busy ? ' tt-ws-card-busy' : ''}`}
      role="button"
      tabIndex={0}
      aria-label={`Открыть workspace ${workspace.name}`}
      onClick={() => {
        if (!busy) onOpen();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (!busy) onOpen();
        }
      }}
    >
      <div className="tt-ws-card-head">
        <span className="tt-ws-icon">
          <Icon name="workspace" size={16} />
        </span>
        <span className="tt-ws-name">{workspace.name}</span>
        {workspace.active && <span className="tt-pill tt-pill-accent">активный</span>}
        <span className="tt-ws-id tt-mono">{workspace.id}</span>
        {onRemove && (
          <button
            type="button"
            className="tt-icon-btn tt-ws-remove"
            title="Убрать из списка (файлы на диске не удаляются)"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onRemove();
            }}
          >
            <Icon name="trash" size={13} />
          </button>
        )}
      </div>
      <div className="tt-ws-path tt-mono" title={workspace.projectDir}>
        {workspace.projectDir}
      </div>
      <div className="tt-ws-meta">
        <span className="tt-pill">Всего: {counts.total}</span>
        {counts.todo > 0 && <span className="tt-pill">Todo: {counts.todo}</span>}
        {counts.in_progress > 0 && (
          <span className="tt-pill tt-pill-accent">В работе: {counts.in_progress}</span>
        )}
        {counts.review > 0 && (
          <span className="tt-pill tt-pill-stale">Review: {counts.review}</span>
        )}
        {counts.blocked > 0 && (
          <span className="tt-pill tt-pill-error">Blocked: {counts.blocked}</span>
        )}
        {counts.invalid > 0 && (
          <span className="tt-pill tt-pill-error">Ошибок в файлах: {counts.invalid}</span>
        )}
        {workspace.last_used_at && (
          <span className="tt-ws-last" title={formatDateTime(workspace.last_used_at)}>
            открыт {relativeTime(workspace.last_used_at)}
          </span>
        )}
      </div>
    </div>
  );
}

/** First page of the tracker: pick a workspace (and see the recent history). */
export function WorkspaceChooser(props: WorkspaceChooserProps): ReactNode {
  const { data } = props;
  const [pathValue, setPathValue] = useState('');
  const [nameValue, setNameValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<void>): Promise<boolean> => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const recent = data.recent
    .map((id) => data.workspaces.find((w) => w.id === id))
    .filter((w): w is WorkspaceInfo => Boolean(w));
  const recentIds = new Set(recent.map((w) => w.id));
  const rest = data.workspaces.filter((w) => !recentIds.has(w.id));
  const suggestions = props.dshSuggestions.filter((s) => !s.registered);

  const submitAdd = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (pathValue.trim() === '') {
      setError('Укажите путь к папке проекта');
      return;
    }
    const ok = await run('add', () =>
      props.onAdd({ projectDir: pathValue.trim(), name: nameValue.trim() || undefined }),
    );
    if (ok) {
      setPathValue('');
      setNameValue('');
    }
  };

  return (
    <div className="tt-page">
      <div className="tt-chooser">
        <div className="tt-chooser-head">
          <h1 className="tt-chooser-title">Выберите workspace</h1>
          <p className="tt-muted tt-chooser-sub">
            Задачи каждого workspace хранятся отдельно, в его папке{' '}
            <span className="tt-mono">tasks/</span>. Активный workspace использует ИИ-агент, если
            явно не указан другой.
          </p>
        </div>

        {error && (
          <div className="tt-banner tt-banner-error" role="alert">
            <Icon name="warning" size={15} />
            <span>{error}</span>
          </div>
        )}

        {recent.length > 0 && (
          <section className="tt-chooser-section">
            <div className="tt-chooser-section-title">
              <Icon name="clock" size={14} />
              Недавние workspace
            </div>
            <div className="tt-ws-grid">
              {recent.map((workspace) => (
                <WorkspaceCard
                  key={workspace.id}
                  workspace={workspace}
                  busy={busy === workspace.id || busy === `remove:${workspace.id}`}
                  onOpen={() => void run(workspace.id, () => props.onOpen(workspace.id))}
                  onRemove={
                    workspace.source === 'state'
                      ? () => void run(`remove:${workspace.id}`, () => props.onRemove(workspace.id))
                      : undefined
                  }
                />
              ))}
            </div>
          </section>
        )}

        <section className="tt-chooser-section">
          <div className="tt-chooser-section-title">
            <Icon name="workspace" size={14} />
            {recent.length > 0 ? 'Остальные workspace' : 'Все workspace'}
          </div>
          {rest.length === 0 ? (
            <div className="tt-small tt-muted">
              {recent.length > 0
                ? 'Других workspace пока нет — добавьте новый ниже.'
                : 'Workspace пока не настроены — добавьте первый ниже.'}
            </div>
          ) : (
            <div className="tt-ws-grid">
              {rest.map((workspace) => (
                <WorkspaceCard
                  key={workspace.id}
                  workspace={workspace}
                  busy={busy === workspace.id || busy === `remove:${workspace.id}`}
                  onOpen={() => void run(workspace.id, () => props.onOpen(workspace.id))}
                  onRemove={
                    workspace.source === 'state'
                      ? () => void run(`remove:${workspace.id}`, () => props.onRemove(workspace.id))
                      : undefined
                  }
                />
              ))}
            </div>
          )}
        </section>

        <section className="tt-panel tt-ws-add-panel">
          <div className="tt-panel-title">Добавить workspace</div>
          <div className="tt-small tt-muted">
            Укажите папку проекта: трекер создаст в ней <span className="tt-mono">tasks/</span> (или
            подключит существующую) и запомнит workspace.
          </div>
          <form className="tt-ws-add" onSubmit={(event) => void submitAdd(event)}>
            <input
              className="tt-input"
              placeholder="Путь к папке проекта, например /home/user/code/my_game"
              aria-label="Путь к папке проекта"
              value={pathValue}
              onChange={(event) => setPathValue(event.target.value)}
              disabled={busy !== null}
            />
            <input
              className="tt-input tt-ws-add-name"
              placeholder="Название (необязательно)"
              aria-label="Название workspace"
              value={nameValue}
              onChange={(event) => setNameValue(event.target.value)}
              disabled={busy !== null}
            />
            <button
              type="submit"
              className="tt-btn tt-btn-primary"
              disabled={busy !== null || pathValue.trim() === ''}
            >
              <Icon name="plus" size={15} />
              {busy === 'add' ? 'Добавление…' : 'Добавить'}
            </button>
          </form>

          {suggestions.length > 0 && (
            <div className="tt-ws-suggestions">
              <div className="tt-small tt-muted">
                Из DeepSeek Harness (нажмите, чтобы добавить и открыть):
              </div>
              <div className="tt-ws-suggestion-list">
                {suggestions.map((suggestion) => (
                  <button
                    key={suggestion.path}
                    type="button"
                    className="tt-ws-suggestion"
                    disabled={busy !== null}
                    title={suggestion.path}
                    onClick={() =>
                      void run(`add:${suggestion.path}`, () =>
                        props.onAdd({ projectDir: suggestion.path, name: suggestion.title }),
                      )
                    }
                  >
                    <Icon name="plus" size={13} />
                    <span className="tt-ws-suggestion-title">{suggestion.title}</span>
                    <span className="tt-ws-suggestion-path tt-mono">{suggestion.path}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        <label className="tt-ws-auto-open">
          <input
            type="checkbox"
            checked={props.autoOpenLast}
            onChange={(event) => props.onToggleAutoOpen(event.target.checked)}
          />
          <span>Открывать последний workspace сразу при запуске</span>
          <span className="tt-small tt-muted">
            (если выключено, при запуске показывается эта страница)
          </span>
        </label>
      </div>
    </div>
  );
}
