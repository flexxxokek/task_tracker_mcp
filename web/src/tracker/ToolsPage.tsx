import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ToolsConfig, ToolsConfigTool, ToolsSnapshotItem } from '@task-tracker/shared';
import type { SchedulerStatus, ToolsOverview } from './data';
import {
  formatDate,
  priorityLabel,
  relativeTime,
  TOOL_MODES,
  toolModeLabel,
  type ToolMode,
} from './format';
import { Icon } from './ui';

export interface ToolsPageProps {
  tools: ToolsOverview | null;
  scheduler: SchedulerStatus | null;
  onSaveConfig: (config: ToolsConfig) => Promise<boolean>;
  onRunScheduler: () => Promise<void>;
  onOpenTask: (id: number) => void;
}

interface TagRuleRow {
  tag: string;
  tools: string;
}

function ruleToolsText(rule: string[] | Record<string, ToolMode> | undefined): string {
  if (!rule) return '';
  if (Array.isArray(rule)) return rule.join(', ');
  return Object.keys(rule).join(', ');
}

function buildTagRules(rows: TagRuleRow[]): ToolsConfig['tag_rules'] {
  const out: ToolsConfig['tag_rules'] = {};
  for (const row of rows) {
    const tag = row.tag.trim();
    if (!tag) continue;
    out[tag] = row.tools
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
  }
  return out;
}

function SnapshotItemCard({ item }: { item: ToolsSnapshotItem }): ReactNode {
  return (
    <div className="tt-tool-item">
      <div className="tt-tool-item-head">
        <span className="tt-tool-item-name">{item.name}</span>
        <span className={`tt-pill${item.type === 'mcp' ? ' tt-pill-accent' : ''}`}>
          {item.type === 'mcp' ? 'MCP' : 'скил'}
        </span>
        <span
          className={`tt-pill${item.status === 'available' ? ' tt-pill-ok' : ' tt-pill-error'}`}
        >
          {item.status === 'available' ? 'доступен' : 'недоступен'}
        </span>
      </div>
      {item.description && <div className="tt-small">{item.description}</div>}
      {item.tools && item.tools.length > 0 && (
        <div className="tt-tool-item-tools">
          {item.tools.map((tool) => (
            <span key={tool} className="tt-tag tt-tag-gray">
              {tool}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function ConfigRow({
  name,
  info,
  value,
  onChange,
  onRemove,
}: {
  name: string;
  info?: { sub: string; note?: string };
  value?: ToolsConfigTool;
  onChange: (next: ToolsConfigTool | undefined) => void;
  onRemove?: () => void;
}): ReactNode {
  return (
    <div className="tt-row-config">
      <div>
        <div className="tt-hint-name">{name}</div>
        {info?.sub && <span className="tt-hint-sub">{info.sub}</span>}
      </div>
      <select
        className="tt-select tt-input-sm"
        aria-label={`Режим ${name}`}
        value={value?.mode ?? ''}
        onChange={(event) => {
          const mode = event.target.value as ToolMode | '';
          if (mode === '') onChange(undefined);
          else onChange({ mode, note: value?.note ?? '' });
        }}
      >
        <option value="">не задано</option>
        {TOOL_MODES.map((mode) => (
          <option key={mode} value={mode}>
            {toolModeLabel(mode)}
          </option>
        ))}
      </select>
      <div style={{ display: 'flex', gap: 4 }}>
        <input
          className="tt-input tt-input-sm"
          placeholder="Заметка «когда применять»"
          value={value?.note ?? ''}
          onChange={(event) => {
            const note = event.target.value;
            if (!value && note === '') return;
            onChange({ mode: value?.mode ?? 'neutral', note });
          }}
        />
        {onRemove && (
          <button type="button" className="tt-icon-btn" title="Удалить пометку" onClick={onRemove}>
            <Icon name="trash" size={14} />
          </button>
        )}
      </div>
    </div>
  );
}

export function ToolsPage({
  tools,
  scheduler,
  onSaveConfig,
  onRunScheduler,
  onOpenTask,
}: ToolsPageProps): ReactNode {
  const [draft, setDraft] = useState<ToolsConfig>({ tools: {}, tag_rules: {} });
  const [tagRows, setTagRows] = useState<TagRuleRow[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [runningScheduler, setRunningScheduler] = useState(false);

  const configFromServer = tools?.config;
  useEffect(() => {
    if (!configFromServer || dirty) return;
    setDraft(configFromServer);
    setTagRows(
      Object.entries(configFromServer.tag_rules ?? {}).map(([tag, rule]) => ({
        tag,
        tools: ruleToolsText(rule),
      })),
    );
  }, [configFromServer, dirty]);

  const snapshotItems = useMemo(() => tools?.snapshot?.items ?? [], [tools]);
  const snapshotByName = useMemo(() => {
    const map = new Map<string, ToolsSnapshotItem>();
    for (const item of snapshotItems) map.set(item.name, item);
    return map;
  }, [snapshotItems]);
  const missingNames = useMemo(
    () =>
      Object.keys(draft.tools)
        .filter((name) => !snapshotByName.has(name))
        .sort(),
    [draft.tools, snapshotByName],
  );
  const snapshotNames = useMemo(
    () => snapshotItems.map((item) => item.name).sort((a, b) => a.localeCompare(b)),
    [snapshotItems],
  );

  const updateTool = (name: string, next: ToolsConfigTool | undefined): void => {
    setDraft((current) => {
      const toolsMap = { ...current.tools };
      if (next === undefined) delete toolsMap[name];
      else toolsMap[name] = next;
      return { ...current, tools: toolsMap };
    });
    setDirty(true);
  };

  const updateTagRows = (rows: TagRuleRow[]): void => {
    setTagRows(rows);
    setDirty(true);
  };

  const save = async (): Promise<void> => {
    setSaving(true);
    try {
      const config: ToolsConfig = {
        tools: draft.tools,
        tag_rules: buildTagRules(tagRows),
      };
      const ok = await onSaveConfig(config);
      if (ok) {
        setDirty(false);
        setDraft(config);
      }
    } finally {
      setSaving(false);
    }
  };

  const runScheduler = async (): Promise<void> => {
    setRunningScheduler(true);
    try {
      await onRunScheduler();
    } finally {
      setRunningScheduler(false);
    }
  };

  if (!tools) {
    return (
      <div className="tt-page">
        <div className="tt-page-inner">
          <div className="tt-panel">
            <div className="tt-empty">Загрузка реестра инструментов…</div>
          </div>
        </div>
      </div>
    );
  }

  const snapshot = tools.snapshot;

  return (
    <div className="tt-page">
      <div className="tt-page-inner">
        {/* ── Snapshot ─────────────────────────────────────────────────── */}
        <section className="tt-panel">
          <div className="tt-panel-head">
            <span className="tt-panel-title">Снимок инструментов</span>
            {!tools.snapshot_present ? (
              <span className="tt-pill">снимка нет</span>
            ) : snapshot && tools.snapshot_errors.length === 0 ? (
              <span className="tt-pill tt-pill-ok">
                <Icon name="check" size={12} /> валиден
              </span>
            ) : snapshot ? (
              <span className="tt-pill tt-pill-error">текущий файл невалиден</span>
            ) : (
              <span className="tt-pill tt-pill-error">невалиден, валидной версии нет</span>
            )}
            {snapshot &&
              (tools.snapshot_stale ? (
                <span className="tt-pill tt-pill-stale">устарел</span>
              ) : (
                <span className="tt-pill tt-pill-ok">свежий</span>
              ))}
            <span className="tt-panel-sub" style={{ marginLeft: 'auto' }}>
              <span className="tt-mono">{tools.snapshot_path}</span>
            </span>
          </div>

          {tools.snapshot_errors.length > 0 && (
            <div className="tt-banner tt-banner-error">
              <Icon name="warning" size={15} />
              <div>
                Ошибки валидации текущего файла снимка:
                <ul>
                  {tools.snapshot_errors.map((error, index) => (
                    <li key={index}>{error}</li>
                  ))}
                </ul>
                {snapshot
                  ? 'Действует предыдущая валидная версия снимка.'
                  : 'Валидного снимка нет: агент получит предупреждение.'}
              </div>
            </div>
          )}
          {tools.config_errors.length > 0 && (
            <div className="tt-banner tt-banner-error">
              <Icon name="warning" size={15} />
              <div>
                Ошибки в tools-config.yaml:
                <ul>
                  {tools.config_errors.map((error, index) => (
                    <li key={index}>{error}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {snapshot ? (
            <>
              <div className="tt-kv">
                <span>
                  Сформирован: <b>{formatDate(snapshot.generated_at)}</b>
                </span>
                <span>
                  (
                  {tools.snapshot_age_hours === null
                    ? '?'
                    : `${tools.snapshot_age_hours.toFixed(1)} ч назад`}
                  , максимум {tools.max_age_hours} ч)
                </span>
                <span>
                  Автор: <b>{snapshot.generated_by}</b>
                </span>
                <span>
                  Элементов: <b>{snapshot.items.length}</b>
                </span>
              </div>
              {snapshot.items.length === 0 ? (
                <div className="tt-small tt-muted">В снимке нет ни одного инструмента.</div>
              ) : (
                <div className="tt-tool-grid">
                  {[...snapshot.items]
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((item) => (
                      <SnapshotItemCard key={item.name} item={item} />
                    ))}
                </div>
              )}
            </>
          ) : (
            <div className="tt-banner tt-banner-info">
              <Icon name="clock" size={15} />
              <span>
                Снимок ещё не создан. Агент запишет его в рамках ежедневной задачи «Обновить снимок
                инструментов» — трекер сам ничего не сканирует.
              </span>
            </div>
          )}
        </section>

        {/* ── Human tool marks ─────────────────────────────────────────── */}
        <section className="tt-panel">
          <div className="tt-panel-head">
            <span className="tt-panel-title">Пометки инструментов</span>
            <span className="tt-panel-sub">
              Файл <span className="tt-mono">tools-config.yaml</span>, пишется только из интерфейса.
              Привязан к имени инструмента, поэтому перезапись снимка его не затирает.
            </span>
            <button
              type="button"
              className="tt-btn tt-btn-primary"
              style={{ marginLeft: 'auto' }}
              disabled={!dirty || saving}
              onClick={() => void save()}
            >
              <Icon name="check" size={15} />
              {saving ? 'Сохранение…' : 'Сохранить настройки'}
            </button>
          </div>
          {dirty && (
            <div className="tt-small tt-muted">
              <span className="tt-dirty-dot" /> Есть несохранённые изменения
            </div>
          )}

          <div>
            <div className="tt-heading" style={{ marginBottom: 4 }}>
              Из снимка
            </div>
            {snapshotNames.length === 0 ? (
              <div className="tt-small tt-muted">
                В снимке нет инструментов — список пуст. Пометки для отсутствующих в снимке
                инструментов показаны ниже.
              </div>
            ) : (
              snapshotNames.map((name) => {
                const item = snapshotByName.get(name);
                const sub = item
                  ? `${item.type === 'mcp' ? 'MCP' : 'скил'} · ${item.status === 'available' ? 'доступен' : 'недоступен'}`
                  : '';
                const value = draft.tools[name];
                return (
                  <ConfigRow
                    key={name}
                    name={name}
                    info={{ sub }}
                    value={value}
                    onChange={(next) => updateTool(name, next)}
                  />
                );
              })
            )}
          </div>

          <div style={{ marginTop: 6 }}>
            <div className="tt-heading" style={{ marginBottom: 4 }}>
              Нет в снимке{' '}
              <span className="tt-muted tt-small" style={{ fontWeight: 400 }}>
                ({missingNames.length})
              </span>
            </div>
            {missingNames.length === 0 ? (
              <div className="tt-small tt-muted">
                Все размеченные инструменты присутствуют в снимке.
              </div>
            ) : (
              missingNames.map((name) => (
                <ConfigRow
                  key={name}
                  name={name}
                  info={{ sub: 'нет в снимке' }}
                  value={draft.tools[name]}
                  onChange={(next) => updateTool(name, next)}
                  onRemove={() => updateTool(name, undefined)}
                />
              ))
            )}
          </div>

          <div style={{ marginTop: 6 }}>
            <div className="tt-heading" style={{ marginBottom: 6 }}>
              Правила по тегам
            </div>
            <div className="tt-small tt-muted" style={{ marginBottom: 8 }}>
              Инструменты из правила подключаются как «рекомендовать» для каждой задачи с этим
              тегом. При конфликте тегов действует приоритет avoid → recommend → neutral.
            </div>
            {tagRows.length === 0 && (
              <div className="tt-small tt-muted" style={{ marginBottom: 8 }}>
                Правил пока нет.
              </div>
            )}
            {tagRows.map((row, index) => (
              <div key={index} className="tt-tag-rule">
                <input
                  className="tt-input tt-input-sm"
                  placeholder="тег, например ui"
                  aria-label="Тег"
                  value={row.tag}
                  onChange={(event) =>
                    updateTagRows(
                      tagRows.map((r, i) => (i === index ? { ...r, tag: event.target.value } : r)),
                    )
                  }
                />
                <input
                  className="tt-input tt-input-sm"
                  placeholder="инструменты через запятую: godot-mcp, gdscript-style"
                  aria-label="Инструменты"
                  value={row.tools}
                  onChange={(event) =>
                    updateTagRows(
                      tagRows.map((r, i) =>
                        i === index ? { ...r, tools: event.target.value } : r,
                      ),
                    )
                  }
                />
                <button
                  type="button"
                  className="tt-icon-btn"
                  title="Удалить правило"
                  onClick={() => updateTagRows(tagRows.filter((_, i) => i !== index))}
                >
                  <Icon name="trash" size={14} />
                </button>
              </div>
            ))}
            <button
              type="button"
              className="tt-btn tt-btn-sm"
              onClick={() => updateTagRows([...tagRows, { tag: '', tools: '' }])}
            >
              <Icon name="plus" size={14} />
              Добавить правило
            </button>
          </div>
        </section>

        {/* ── Scheduler ────────────────────────────────────────────────── */}
        {scheduler && (
          <section className="tt-panel">
            <div className="tt-panel-head">
              <span className="tt-panel-title">Повторяющиеся задачи</span>
              <span className={`tt-pill${scheduler.running ? ' tt-pill-ok' : ''}`}>
                {scheduler.running ? 'планировщик работает' : 'планировщик остановлен'}
              </span>
              <span className="tt-panel-sub">
                {scheduler.last_check_at
                  ? `Последняя проверка: ${formatDate(scheduler.last_check_at)} (${relativeTime(scheduler.last_check_at)})`
                  : 'Проверок ещё не было'}
                {scheduler.next_check_at
                  ? ` · следующая: ${formatDate(scheduler.next_check_at)}`
                  : ''}
              </span>
              <button
                type="button"
                className="tt-btn tt-btn-sm"
                style={{ marginLeft: 'auto' }}
                disabled={runningScheduler}
                onClick={() => void runScheduler()}
              >
                <Icon name="refresh" size={14} />
                {runningScheduler ? 'Проверка…' : 'Проверить сейчас'}
              </button>
            </div>
            {scheduler.errors.length > 0 && (
              <div className="tt-banner tt-banner-error">
                <Icon name="warning" size={15} />
                <div>
                  Ошибки recurring.yaml:
                  <ul>
                    {scheduler.errors.map((error, index) => (
                      <li key={index}>{error}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            <div style={{ overflowX: 'auto' }}>
              <table className="tt-table">
                <thead>
                  <tr>
                    <th>Шаблон</th>
                    <th>Период</th>
                    <th>Приоритет</th>
                    <th>ИИ</th>
                    <th>Открытая задача</th>
                    <th>Последнее создание</th>
                    <th>Статус</th>
                  </tr>
                </thead>
                <tbody>
                  {scheduler.templates.map((template) => (
                    <tr key={template.key}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{template.title}</div>
                        <div className="tt-small tt-muted">
                          <span className="tt-mono">{template.key}</span>
                          {template.builtin ? ' · встроенный' : ' · из recurring.yaml'}
                          {template.tags.length > 0 ? ` · теги: ${template.tags.join(', ')}` : ''}
                        </div>
                      </td>
                      <td>{template.every === 'daily' ? 'ежедневно' : 'еженедельно'}</td>
                      <td>{priorityLabel(template.priority)}</td>
                      <td>{template.ai_allowed ? 'да' : 'нет'}</td>
                      <td>
                        {template.open_task_id !== null ? (
                          <button
                            type="button"
                            className="tt-btn tt-btn-sm tt-btn-ghost"
                            onClick={() => onOpenTask(template.open_task_id as number)}
                          >
                            #{template.open_task_id}
                          </button>
                        ) : (
                          <span className="tt-muted">нет</span>
                        )}
                      </td>
                      <td>
                        {template.last_created_at ? (
                          <span title={formatDate(template.last_created_at)}>
                            {relativeTime(template.last_created_at)}
                          </span>
                        ) : (
                          <span className="tt-muted">—</span>
                        )}
                      </td>
                      <td>
                        {!template.enabled ? (
                          <span className="tt-pill">выключен</span>
                        ) : template.open_task_id !== null ? (
                          <span className="tt-pill">ждёт выполнения</span>
                        ) : template.due ? (
                          <span className="tt-pill tt-pill-stale">пора создать</span>
                        ) : (
                          <span className="tt-pill tt-pill-ok">не пора</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="tt-small tt-muted">
              Пропущенные периоды не накапливаются: для каждого шаблона создаётся максимум одна
              открытая карточка. Встроенный шаблон «Обновить снимок инструментов» включён всегда.
            </div>
          </section>
        )}
        {dirty && (
          <div className="tt-save-bar">
            <span className="tt-small">
              <span className="tt-dirty-dot" />
              Есть несохранённые изменения пометок и правил по тегам
            </span>
            <span style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="tt-btn tt-btn-sm"
                disabled={saving}
                onClick={() => {
                  setDirty(false);
                  if (configFromServer) {
                    setDraft(configFromServer);
                    setTagRows(
                      Object.entries(configFromServer.tag_rules ?? {}).map(([tag, rule]) => ({
                        tag,
                        tools: ruleToolsText(rule),
                      })),
                    );
                  }
                }}
              >
                Отменить
              </button>
              <button
                type="button"
                className="tt-btn tt-btn-primary tt-btn-sm"
                disabled={saving}
                onClick={() => void save()}
              >
                <Icon name="check" size={14} />
                {saving ? 'Сохранение…' : 'Сохранить настройки'}
              </button>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
