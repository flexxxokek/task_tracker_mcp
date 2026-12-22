import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  TrackerClient,
  type BatchHandoffHandler,
  type DshWorkspaceSuggestion,
  type HandoffHandler,
  type WorkspaceListResponse,
} from './data';
import { TRACKER_CSS } from './styles';
import { Icon } from './ui';
import { WorkspaceBoard } from './WorkspaceBoard';
import { WorkspaceChooser } from './WorkspaceChooser';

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
  /** DSH integration: open a new harness session for a task in its workspace. */
  onHandToAgent?: HandoffHandler;
  /** DSH integration: open a new harness session for every AI-visible Todo task. */
  onHandBatchToAgent?: BatchHandoffHandler;
}

const AUTO_OPEN_KEY = 'tt-auto-open-last-workspace';

function readAutoOpen(): boolean {
  try {
    const value = localStorage.getItem(AUTO_OPEN_KEY);
    return value === null ? true : value === '1';
  } catch {
    return true;
  }
}

function writeAutoOpen(value: boolean): void {
  try {
    localStorage.setItem(AUTO_OPEN_KEY, value ? '1' : '0');
  } catch {
    // storage can be unavailable in sandboxed frames
  }
}

/**
 * Workspace gate: loads the list of workspaces, opens the previous workspace
 * by default when there is one (or the only workspace), otherwise shows the
 * chooser page with the recent-workspace history. A selected workspace is
 * rendered through WorkspaceBoard.
 */
export function TrackerApp({
  apiBase = '',
  embedded = false,
  theme,
  onToggleTheme,
  onOpenInBrowser,
  onChangeApiBase,
  onHandToAgent,
  onHandBatchToAgent,
}: TrackerAppProps): ReactNode {
  const rootClient = useMemo(() => new TrackerClient(apiBase), [apiBase]);
  const [list, setList] = useState<WorkspaceListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [baseUrlDraft, setBaseUrlDraft] = useState(apiBase);
  const [autoOpenLast, setAutoOpenLast] = useState<boolean>(readAutoOpen);
  const [dshSuggestions, setDshSuggestions] = useState<DshWorkspaceSuggestion[]>([]);
  const initializedFor = useRef<string | null>(null);
  const autoOpenRef = useRef(autoOpenLast);
  autoOpenRef.current = autoOpenLast;
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;

  useEffect(() => {
    setBaseUrlDraft(apiBase);
  }, [apiBase]);

  const bootstrap = useCallback(
    async (silent = false): Promise<void> => {
      if (!silent) setLoading(true);
      try {
        const data = await rootClient.listWorkspaces();
        let nextList = data;
        if (initializedFor.current !== apiBase) {
          initializedFor.current = apiBase;
          let initial: string | null = null;
          if (
            autoOpenRef.current &&
            data.lastWorkspace &&
            data.workspaces.some((w) => w.id === data.lastWorkspace)
          ) {
            initial = data.lastWorkspace;
          } else if (data.workspaces.length === 1) {
            initial = data.workspaces[0].id;
          }
          if (initial) {
            if (data.lastWorkspace !== initial) {
              // first visit of the only workspace: record it in the history
              try {
                nextList = await rootClient.openWorkspace(initial);
              } catch {
                // the board can still load the workspace directly
              }
            }
            setSelectedId(initial);
          } else {
            setSelectedId(null);
          }
        }
        setList(nextList);
        setConnectionError(null);
      } catch (error) {
        setConnectionError(error instanceof Error ? error.message : String(error));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [rootClient, apiBase],
  );

  // (re)load when the server URL changes / on mount
  useEffect(() => {
    initializedFor.current = null;
    setSelectedId(null);
    setList(null);
    setDshSuggestions([]);
    setConnectionError(null);
    setLoading(true);
    void bootstrap();
  }, [apiBase, bootstrap]);

  // While the server is unreachable, retry silently so the page connects by itself.
  useEffect(() => {
    if (loading || !connectionError || list) return undefined;
    const timer = window.setInterval(() => {
      void bootstrap(true);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [loading, connectionError, list, bootstrap]);

  // DeepSeek Harness workspaces as suggestions on the chooser page (never auto-imported).
  const chooserVisible = selectedId === null && list !== null;
  useEffect(() => {
    if (!chooserVisible) return undefined;
    let cancelled = false;
    void rootClient
      .dshWorkspaces()
      .then((res) => {
        if (!cancelled) setDshSuggestions(res.available ?? []);
      })
      .catch(() => {
        if (!cancelled) setDshSuggestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [chooserVisible, rootClient]);

  const refreshList = useCallback(async (): Promise<void> => {
    try {
      setList(await rootClient.listWorkspaces());
    } catch {
      // keep the current list
    }
  }, [rootClient]);

  const handleOpen = useCallback(
    async (id: string): Promise<void> => {
      const data = await rootClient.openWorkspace(id);
      setList(data);
      setSelectedId(id);
    },
    [rootClient],
  );

  const handleAdd = useCallback(
    async (input: { projectDir: string; name?: string }): Promise<void> => {
      const added = await rootClient.addWorkspace(input);
      setList(added);
      const opened = await rootClient.openWorkspace(added.workspace.id);
      setList(opened);
      setSelectedId(added.workspace.id);
    },
    [rootClient],
  );

  const handleRemove = useCallback(
    async (id: string): Promise<void> => {
      const data = await rootClient.removeWorkspace(id);
      setList(data);
      if (selectedIdRef.current === id) setSelectedId(null);
    },
    [rootClient],
  );

  const handleSwitchWorkspace = useCallback((): void => {
    setSelectedId(null);
    void refreshList();
  }, [refreshList]);

  const toggleAutoOpen = (value: boolean): void => {
    setAutoOpenLast(value);
    autoOpenRef.current = value;
    writeAutoOpen(value);
  };

  const selectedWorkspace =
    selectedId && list ? (list.workspaces.find((w) => w.id === selectedId) ?? null) : null;

  if (selectedWorkspace) {
    return (
      <WorkspaceBoard
        key={`${apiBase}:${selectedWorkspace.id}`}
        apiBase={apiBase}
        workspace={selectedWorkspace}
        embedded={embedded}
        theme={theme}
        onToggleTheme={onToggleTheme}
        onOpenInBrowser={onOpenInBrowser}
        onHandToAgent={onHandToAgent}
        onHandBatchToAgent={onHandBatchToAgent}
        onSwitchWorkspace={handleSwitchWorkspace}
      />
    );
  }

  const rootClass = `tt-root${embedded ? ' tt-embedded' : ''}`;
  const rootThemeProps = embedded ? {} : { 'data-theme': theme ?? 'light' };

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
              aria-label="Сменить тему"
            >
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={17} />
            </button>
          )}
        </div>
      </div>

      {loading && !list ? (
        <div className="tt-empty">Загрузка workspace…</div>
      ) : !list && connectionError ? (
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
                aria-label="Адрес сервера трекера"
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
            трекера. Адрес: <span className="tt-mono">{rootClient.base || 'текущий адрес'}</span>.
            Страница переподключится автоматически.
          </div>
          <button type="button" className="tt-btn" onClick={() => void bootstrap()}>
            <Icon name="refresh" size={15} />
            Повторить
          </button>
        </div>
      ) : list ? (
        <WorkspaceChooser
          data={list}
          autoOpenLast={autoOpenLast}
          onToggleAutoOpen={toggleAutoOpen}
          onOpen={handleOpen}
          onAdd={handleAdd}
          onRemove={handleRemove}
          dshSuggestions={dshSuggestions.filter((s) => !s.registered)}
        />
      ) : (
        <div className="tt-empty">Загрузка workspace…</div>
      )}
    </div>
  );
}
