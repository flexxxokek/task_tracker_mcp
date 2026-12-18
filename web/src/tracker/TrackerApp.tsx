import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TaskView, ToolsConfig, UpdateTaskHumanInput } from '@task-tracker/shared';
import { Board } from './Board';
import { ApiError, TrackerClient, type SchedulerStatus, type ToolsOverview } from './data';
import type { Status } from './format';
import { TRACKER_CSS } from './styles';
import { TaskModal } from './TaskModal';
import { ToolsPage } from './ToolsPage';
import { Icon, ToastHost, type ToastItem } from './ui';
import { WorkingPanel } from './WorkingPanel';

export interface TrackerAppProps {
  /** '' for same-origin standalone UI, or a full base URL such as http://127.0.0.1:4317. */
  apiBase?: string;
  /** Inside DeepSeek Harness: inherit host theme tokens and host font. */
  embedded?: boolean;
  /** Standalone theme; ignored when embedded. */
  theme?: 'light' | 'dark';
  onToggleTheme?: () => void;
  /** DSH integration: open the standalone UI in the harness browser tab. */
  onOpenInBrowser?: () => void;
  /** DSH integration: change the tracker server URL from the offline screen. */
  onChangeApiBase?: (base: string) => void;
}

type LiveState = 'connecting' | 'on' | 'off';

function initialPanelOpen(): boolean {
  return typeof window === 'undefined' ? true : window.innerWidth > 1020;
}

export function TrackerApp({
  apiBase = '',
  embedded = false,
  theme,
  onToggleTheme,
  onOpenInBrowser,
  onChangeApiBase,
}: TrackerAppProps): ReactNode {
  const client = useMemo(() => new TrackerClient(apiBase), [apiBase]);
  const [tasks, setTasks] = useState<TaskView[]>([]);
  const [invalid, setInvalid] = useState<
    Array<{ fileName: string; folder: string; error: string }>
  >([]);
  const [tools, setTools] = useState<ToolsOverview | null>(null);
  const [scheduler, setScheduler] = useState<SchedulerStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [live, setLive] = useState<LiveState>('connecting');
  const [view, setView] = useState<'board' | 'tools'>('board');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [tagFilter, setTagFilter] = useState('');
  const [aiFilter, setAiFilter] = useState<'all' | 'ai' | 'human'>('all');
  const [search, setSearch] = useState('');
  const [panelOpen, setPanelOpen] = useState(initialPanelOpen);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const panelToggledByUser = useRef(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [baseUrlDraft, setBaseUrlDraft] = useState(apiBase);
  const toastId = useRef(0);
  const toastTimers = useRef<number[]>([]);

  useEffect(() => {
    setBaseUrlDraft(apiBase);
  }, [apiBase]);

  useEffect(
    () => () => {
      for (const timer of toastTimers.current) window.clearTimeout(timer);
    },
    [],
  );

  // Collapse the "now" panel automatically when the available width is small
  // (narrow laptops, or a narrower DeepSeek Harness main column) unless the
  // user has already toggled it manually.
  useEffect(() => {
    if (!rootEl || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      if (width > 0 && width < 1420 && !panelToggledByUser.current) setPanelOpen(false);
    });
    observer.observe(rootEl);
    return () => observer.disconnect();
  }, [rootEl]);

  const showToast = useCallback((text: string, kind: ToastItem['kind'] = 'info'): void => {
    const id = (toastId.current += 1);
    toastId.current = id;
    setToasts((current) => [...current.slice(-3), { id, kind, text }]);
    const timer = window.setTimeout(() => {
      setToasts((current) => current.filter((t) => t.id !== id));
    }, 4500);
    toastTimers.current.push(timer);
  }, []);

  const dismissToast = useCallback((id: number): void => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const errorMessage = (error: unknown): string =>
    error instanceof ApiError || error instanceof Error ? error.message : String(error);

  const refreshTasks = useCallback(async (): Promise<void> => {
    try {
      const result = await client.listTasks();
      setTasks(result.tasks);
      setInvalid(result.invalid);
      setConnectionError(null);
    } catch (error) {
      setConnectionError(errorMessage(error));
    }
  }, [client]);

  const refreshTools = useCallback(async (): Promise<void> => {
    try {
      setTools(await client.getTools());
    } catch {
      // keep the previous overview; the connection banner covers outages
    }
  }, [client]);

  const refreshScheduler = useCallback(async (): Promise<void> => {
    try {
      setScheduler(await client.getScheduler());
    } catch {
      // optional data
    }
  }, [client]);

  const bootstrap = useCallback(
    async (silent = false): Promise<void> => {
      if (!silent) setLoading(true);
      try {
        const [taskResult, toolsResult, schedulerResult] = await Promise.all([
          client.listTasks(),
          client.getTools(),
          client.getScheduler(),
        ]);
        setTasks(taskResult.tasks);
        setInvalid(taskResult.invalid);
        setTools(toolsResult);
        setScheduler(schedulerResult);
        setConnectionError(null);
      } catch (error) {
        setConnectionError(errorMessage(error));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [client],
  );

  // While the server is unreachable, retry silently in the background so the
  // page connects by itself once the tracker is started.
  useEffect(() => {
    if (loading || !connectionError || tasks.length > 0) return undefined;
    const timer = window.setInterval(() => {
      void bootstrap(true);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [loading, connectionError, tasks.length, bootstrap]);

  // (re)load when the tracker URL changes
  useEffect(() => {
    setTasks([]);
    setInvalid([]);
    setTools(null);
    setScheduler(null);
    setSelectedId(null);
    setSelectedIds(new Set());
    void bootstrap();
  }, [bootstrap]);

  // SSE live updates
  useEffect(() => {
    if (typeof EventSource === 'undefined') return undefined;
    const source = new EventSource(client.eventsUrl);
    let taskTimer: number | undefined;
    setLive('connecting');
    source.onopen = () => setLive('on');
    source.onerror = () => setLive('off');
    const scheduleTasks = (): void => {
      window.clearTimeout(taskTimer);
      taskTimer = window.setTimeout(() => {
        void refreshTasks();
      }, 30);
    };
    const onReady = (): void => {
      setLive('on');
      void refreshTasks();
      void refreshTools();
      void refreshScheduler();
    };
    const onSnapshot = (): void => {
      void refreshTools();
      void refreshTasks();
    };
    source.addEventListener('ready', onReady);
    source.addEventListener('task.created', scheduleTasks);
    source.addEventListener('task.updated', scheduleTasks);
    source.addEventListener('task.deleted', scheduleTasks);
    source.addEventListener('snapshot.updated', onSnapshot);
    return () => {
      window.clearTimeout(taskTimer);
      source.close();
    };
  }, [client, refreshTasks, refreshTools, refreshScheduler]);

  // drop selections of tasks that disappeared
  useEffect(() => {
    setSelectedIds((previous) => {
      if (previous.size === 0) return previous;
      const alive = new Set(tasks.map((t) => t.id));
      const next = new Set([...previous].filter((id) => alive.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }, [tasks]);

  const withToast = useCallback(
    async (fn: () => Promise<unknown>, success?: string): Promise<boolean> => {
      try {
        await fn();
        if (success) showToast(success, 'success');
        return true;
      } catch (error) {
        showToast(errorMessage(error), 'error');
        return false;
      }
    },
    [showToast],
  );

  // ── actions ─────────────────────────────────────────────────────────────
  const handleQuickAdd = async (title: string, status: Status): Promise<void> => {
    const ok = await withToast(async () => {
      await client.createTask({ title, status: status === 'inbox' ? 'inbox' : 'todo' });
      await refreshTasks();
    });
    if (!ok) throw new Error('create failed');
  };

  const handleMoveTask = async (id: number, status: Status, order: number): Promise<void> => {
    const previous = tasks;
    setTasks((current) => current.map((t) => (t.id === id ? { ...t, status, order } : t)));
    const ok = await withToast(async () => {
      await client.moveTask(id, { status, order });
      await refreshTasks();
    });
    if (!ok) setTasks(previous);
  };

  const handleModalMove = async (id: number, status: Status): Promise<boolean> => {
    return withToast(async () => {
      await client.moveTask(id, { status });
      await refreshTasks();
    });
  };

  const handleUpdate = async (id: number, patch: UpdateTaskHumanInput): Promise<boolean> => {
    return withToast(async () => {
      await client.updateTask(id, patch);
      await refreshTasks();
    });
  };

  const handleDelete = async (id: number): Promise<boolean> => {
    const ok = await withToast(async () => {
      await client.deleteTask(id);
      await refreshTasks();
    }, 'Задача удалена');
    if (ok) {
      setSelectedId(null);
      setSelectedIds((current) => {
        const next = new Set(current);
        next.delete(id);
        return next;
      });
    }
    return ok;
  };

  const handleJournal = async (
    id: number,
    type: 'comment' | 'feedback' | 'answer',
    text: string,
  ): Promise<boolean> => {
    return withToast(async () => {
      await client.addJournal(id, type, text);
      await refreshTasks();
    }, 'Запись добавлена');
  };

  const handleAccept = async (id: number): Promise<boolean> => {
    return withToast(async () => {
      await client.acceptTask(id);
      await refreshTasks();
    }, 'Задача принята');
  };

  const handleReturn = async (id: number, comment: string): Promise<boolean> => {
    return withToast(async () => {
      await client.returnTask(id, comment);
      await refreshTasks();
    }, 'Задача возвращена в Todo');
  };

  const handleAnswer = async (id: number, answer: string): Promise<boolean> => {
    return withToast(async () => {
      await client.answerTask(id, answer);
      await refreshTasks();
    }, 'Ответ добавлен, задача возвращена в Todo');
  };

  const handleUpload = async (id: number, file: File): Promise<boolean> => {
    return withToast(async () => {
      await client.uploadAttachment(id, file);
      await refreshTasks();
    }, 'Файл прикреплён');
  };

  const handleSaveToolsConfig = async (config: ToolsConfig): Promise<boolean> => {
    return withToast(async () => {
      const overview = await client.saveToolsConfig(config);
      setTools(overview);
    }, 'Пометки инструментов сохранены');
  };

  const handleRunScheduler = async (): Promise<void> => {
    await withToast(async () => {
      const result = await client.runScheduler();
      setScheduler(result.status);
      await refreshTasks();
      if (result.created.length > 0) {
        showToast(
          `Создано задач: ${result.created.length} (#${result.created.join(', #')})`,
          'success',
        );
      } else {
        showToast('Новых задач не требуется', 'info');
      }
    });
  };

  const handleBulkAi = async (aiAllowed: boolean): Promise<void> => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    const ok = await withToast(
      async () => {
        await client.bulkAiAllowed(ids, aiAllowed);
        await refreshTasks();
      },
      aiAllowed ? 'ИИ разрешён для выбранных задач' : 'ИИ запрещён для выбранных задач',
    );
    if (ok) setSelectedIds(new Set());
  };

  const toggleSelect = (id: number): void => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // ── derived ─────────────────────────────────────────────────────────────
  const allTags = useMemo(
    () => [...new Set(tasks.flatMap((t) => t.tags))].sort((a, b) => a.localeCompare(b)),
    [tasks],
  );

  const filteredTasks = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return tasks.filter((task) => {
      if (tagFilter && !task.tags.includes(tagFilter)) return false;
      if (aiFilter === 'ai' && !task.ai_allowed) return false;
      if (aiFilter === 'human' && task.ai_allowed) return false;
      if (needle) {
        const haystack = [
          `#${task.id}`,
          task.title,
          task.description,
          task.tags.join(' '),
          task.criteria.map((c) => c.text).join(' '),
          task.journal.map((j) => j.text).join(' '),
        ]
          .join('\n')
          .toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
  }, [tasks, tagFilter, aiFilter, search]);

  const waitingCounts = useMemo(
    () => ({
      review: tasks.filter((t) => t.status === 'review').length,
      blocked: tasks.filter((t) => t.status === 'blocked').length,
    }),
    [tasks],
  );

  const selectedTask = useMemo(
    () => (selectedId === null ? null : (tasks.find((t) => t.id === selectedId) ?? null)),
    [tasks, selectedId],
  );

  const command = tagFilter ? `Начинай (тег: ${tagFilter})` : 'Начинай';

  const copyCommand = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(command);
      showToast(`Скопировано: «${command}»`, 'success');
    } catch {
      window.prompt('Скопируйте команду для агента:', command);
    }
  };

  const rootClass = `tt-root${embedded ? ' tt-embedded' : ''}`;
  const rootThemeProps = embedded ? {} : { 'data-theme': theme ?? 'light' };

  // ── offline / initial load screen ───────────────────────────────────────
  if (!loading && connectionError && tasks.length === 0) {
    return (
      <div className={rootClass} {...rootThemeProps}>
        <style>{TRACKER_CSS}</style>
        <div className="tt-topbar">
          <div className="tt-brand">
            <span className="tt-brand-mark">
              <Icon name="wrench" size={15} />
            </span>
            Task Tracker
          </div>
          <div className="tt-topbar-actions">
            {onToggleTheme && (
              <button
                type="button"
                className="tt-icon-btn"
                onClick={onToggleTheme}
                title="Сменить тему"
              >
                <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
              </button>
            )}
          </div>
        </div>
        <div className="tt-conn-error">
          <div className="tt-brand-mark" style={{ width: 38, height: 38 }}>
            <Icon name="warning" size={20} />
          </div>
          <div className="tt-panel-title">Нет связи с сервером трекера</div>
          <div className="tt-muted">{connectionError}</div>
          {onChangeApiBase ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center' }}>
              <div className="tt-small tt-muted">Адрес сервера трекера</div>
              <input
                className="tt-input"
                value={baseUrlDraft}
                placeholder="http://127.0.0.1:4317"
                onChange={(event) => setBaseUrlDraft(event.target.value)}
              />
              <button
                type="button"
                className="tt-btn tt-btn-primary"
                onClick={() => onChangeApiBase(baseUrlDraft.trim() || 'http://127.0.0.1:4317')}
              >
                Подключиться
              </button>
            </div>
          ) : null}
          <div className="tt-small tt-muted">
            Сервер трекера должен быть запущен: <span className="tt-mono">npm start</span> в папке
            трекера. Адрес: <span className="tt-mono">{client.base || 'текущий адрес'}</span>.
            Страница переподключится автоматически.
          </div>
          <button type="button" className="tt-btn" onClick={() => void bootstrap()}>
            <Icon name="refresh" size={15} />
            Повторить
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={setRootEl} className={rootClass} {...rootThemeProps}>
      <style>{TRACKER_CSS}</style>

      <div className="tt-topbar">
        <div className="tt-brand">
          <span className="tt-brand-mark">
            <Icon name="wrench" size={15} />
          </span>
          Task Tracker
        </div>
        <div className="tt-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'board'}
            className={`tt-tab${view === 'board' ? ' tt-tab-active' : ''}`}
            onClick={() => setView('board')}
          >
            Доска
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'tools'}
            className={`tt-tab${view === 'tools' ? ' tt-tab-active' : ''}`}
            onClick={() => setView('tools')}
          >
            <Icon name="wrench" size={13} />
            Инструменты
          </button>
        </div>
        <div className="tt-topbar-actions">
          <span
            className={`tt-live ${live === 'on' ? 'tt-live-on' : live === 'off' ? 'tt-live-off' : ''}`}
            title={
              live === 'on'
                ? 'Обновления приходят по SSE'
                : 'Соединение SSE потеряно, переподключение…'
            }
          >
            <span className="tt-live-dot" />
            {live === 'on' ? 'онлайн' : live === 'off' ? 'переподключение' : 'подключение…'}
          </span>
          <button
            type="button"
            className="tt-btn tt-btn-sm"
            onClick={() => void copyCommand()}
            title="Скопировать сообщение для агента, чтобы он взял задачу из Todo"
          >
            <Icon name="copy" size={14} />
            Копировать команду для агента
          </button>
          {onOpenInBrowser && (
            <button
              type="button"
              className="tt-btn tt-btn-sm"
              onClick={onOpenInBrowser}
              title="Открыть веб-версию трекера во вкладке браузера DeepSeek Harness"
            >
              <Icon name="external" size={14} />
              Открыть во вкладке браузера
            </button>
          )}
          {onToggleTheme && (
            <button
              type="button"
              className="tt-icon-btn"
              onClick={onToggleTheme}
              title={theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}
              aria-label="Сменить тему"
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
            </button>
          )}
        </div>
      </div>

      {view === 'board' && (
        <div className="tt-filters">
          <div className="tt-search">
            <span className="tt-search-icon">
              <Icon name="search" size={14} />
            </span>
            <input
              className="tt-input"
              placeholder="Поиск по задачам…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Поиск по задачам"
            />
          </div>
          <select
            className="tt-select"
            value={tagFilter}
            onChange={(event) => setTagFilter(event.target.value)}
            aria-label="Фильтр по тегу"
          >
            <option value="">Все теги</option>
            {allTags.map((tag) => (
              <option key={tag} value={tag}>
                {tag}
              </option>
            ))}
          </select>
          <select
            className="tt-select"
            value={aiFilter}
            onChange={(event) => setAiFilter(event.target.value as 'all' | 'ai' | 'human')}
            aria-label="Фильтр по доступу ИИ"
          >
            <option value="all">Все задачи</option>
            <option value="ai">Только для ИИ</option>
            <option value="human">Только для меня</option>
          </select>
          <button
            type="button"
            className="tt-btn tt-btn-sm"
            onClick={() => {
              panelToggledByUser.current = true;
              setPanelOpen((v) => !v);
            }}
            title="Панель «Сейчас в работе»"
          >
            <Icon name="panel" size={14} />
            {panelOpen ? 'Скрыть «Сейчас в работе»' : '«Сейчас в работе»'}
          </button>
          <span className="tt-filter-count">
            Показано {filteredTasks.length} из {tasks.length}
            {invalid.length > 0 ? ` · ошибок в файлах: ${invalid.length}` : ''}
          </span>
        </div>
      )}

      {connectionError && tasks.length > 0 && (
        <div className="tt-banner tt-banner-warn" style={{ margin: '8px 16px 0' }}>
          <Icon name="warning" size={15} />
          <span>
            Связь с сервером трекера потеряна: {connectionError}. Данные могут быть устаревшими.
          </span>
        </div>
      )}

      <div className="tt-workspace">
        <div className="tt-board-view" style={{ display: view === 'board' ? 'flex' : 'none' }}>
          <div className="tt-main">
            {selectedIds.size > 0 && (
              <div
                className="tt-action-panel"
                style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}
              >
                <span className="tt-small">
                  Выбрано карточек: <b>{selectedIds.size}</b>
                </span>
                <button
                  type="button"
                  className="tt-btn tt-btn-sm"
                  onClick={() => void handleBulkAi(true)}
                >
                  <Icon name="robot" size={14} />
                  Разрешить ИИ
                </button>
                <button
                  type="button"
                  className="tt-btn tt-btn-sm"
                  onClick={() => void handleBulkAi(false)}
                >
                  <Icon name="lock" size={13} />
                  Запретить ИИ
                </button>
                <button
                  type="button"
                  className="tt-btn tt-btn-sm tt-btn-ghost"
                  onClick={() => setSelectedIds(new Set())}
                >
                  Снять выделение
                </button>
              </div>
            )}
            {invalid.length > 0 && (
              <div className="tt-error-list">
                <div className="tt-small tt-muted">
                  Файлы задач с ошибками (не показываются агенту и не перезаписываются сервером,
                  пока не исправлены):
                </div>
                {invalid.map((file) => (
                  <div key={`${file.folder}/${file.fileName}`} className="tt-error-card">
                    <Icon name="warning" size={15} />
                    <div>
                      <div className="tt-error-card-title">
                        {file.folder}/{file.fileName}
                      </div>
                      <div>{file.error}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {loading && tasks.length === 0 ? (
              <div className="tt-empty">Загрузка задач…</div>
            ) : (
              <Board
                tasks={filteredTasks}
                waitingCounts={waitingCounts}
                selectedIds={selectedIds}
                onToggleSelect={toggleSelect}
                onOpenTask={setSelectedId}
                onQuickAdd={handleQuickAdd}
                onMoveTask={handleMoveTask}
              />
            )}
          </div>
          {panelOpen && (
            <WorkingPanel
              tasks={tasks}
              onOpenTask={setSelectedId}
              onClose={() => {
                panelToggledByUser.current = true;
                setPanelOpen(false);
              }}
            />
          )}
        </div>
        <div className="tt-tools-view" style={{ display: view === 'tools' ? 'flex' : 'none' }}>
          <ToolsPage
            tools={tools}
            scheduler={scheduler}
            onSaveConfig={handleSaveToolsConfig}
            onRunScheduler={handleRunScheduler}
            onOpenTask={(id) => {
              setView('board');
              setSelectedId(id);
            }}
          />
        </div>
      </div>

      {selectedTask && (
        <TaskModal
          key={selectedTask.id}
          task={selectedTask}
          tools={tools}
          attachmentUrl={(taskId, name) => client.attachmentUrl(taskId, name)}
          onClose={() => setSelectedId(null)}
          onUpdate={handleUpdate}
          onMove={handleModalMove}
          onDelete={handleDelete}
          onJournal={handleJournal}
          onAccept={handleAccept}
          onReturn={handleReturn}
          onAnswer={handleAnswer}
          onUpload={handleUpload}
        />
      )}
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
