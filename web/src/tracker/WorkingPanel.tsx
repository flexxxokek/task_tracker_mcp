import type { ReactNode } from 'react';
import { ACTOR_LABELS, type JournalEntry, type TaskView } from '@task-tracker/shared';
import { criteriaProgress, formatDate, journalTypeLabel, relativeTime } from './format';
import { Icon } from './ui';

export function WorkingPanel({
  tasks,
  onOpenTask,
  onClose,
}: {
  tasks: TaskView[];
  onOpenTask: (id: number) => void;
  onClose: () => void;
}): ReactNode {
  const inProgress = tasks.filter((t) => t.status === 'in_progress');
  const reviewCount = tasks.filter((t) => t.status === 'review').length;
  const blockedCount = tasks.filter((t) => t.status === 'blocked').length;
  const feed: Array<{ task: TaskView; entry: JournalEntry }> = [];
  for (const task of tasks) {
    for (const entry of task.journal) feed.push({ task, entry });
  }
  feed.sort((a, b) => Date.parse(b.entry.time) - Date.parse(a.entry.time));
  const latest = feed.slice(0, 10);
  const now = Date.now();

  return (
    <aside className="tt-now" aria-label="Сейчас в работе">
      <div className="tt-now-head">
        <Icon name="clock" size={16} />
        Сейчас в работе
        <button type="button" className="tt-icon-btn" onClick={onClose} aria-label="Скрыть панель">
          <Icon name="close" size={16} />
        </button>
      </div>
      <div className="tt-now-body">
        <div>
          <div className="tt-now-section-title">У агента в работе</div>
          {inProgress.length === 0 ? (
            <div className="tt-now-empty">Сейчас нет задач в статусе In Progress.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {inProgress.map((task) => {
                const progress = criteriaProgress(task.criteria);
                return (
                  <div
                    key={task.id}
                    className="tt-now-task"
                    role="button"
                    tabIndex={0}
                    onClick={() => onOpenTask(task.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') onOpenTask(task.id);
                    }}
                  >
                    <div className="tt-card-title">
                      #{task.id} {task.title}
                    </div>
                    <div className="tt-card-meta">
                      <span>
                        Критерии: {progress.checked}/{progress.total}
                      </span>
                      <span>·</span>
                      <span>обновлено {relativeTime(task.updated_at, now)}</span>
                      {!task.ai_allowed && (
                        <span className="tt-warn-icon" title={task.warnings.join(' ')}>
                          <Icon name="warning" size={12} />
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <div>
          <div className="tt-now-section-title">Ждут вашего решения</div>
          <div className="tt-kv">
            <span>
              <b>{reviewCount}</b> на проверке
            </span>
            <span>
              <b>{blockedCount}</b> заблокировано
            </span>
          </div>
        </div>
        <div>
          <div className="tt-now-section-title">Последние записи журнала</div>
          {latest.length === 0 ? (
            <div className="tt-now-empty">Журнал пока пуст.</div>
          ) : (
            <div>
              {latest.map(({ task, entry }, index) => (
                <div key={`${task.id}-${entry.time}-${index}`} className="tt-feed-item">
                  <div className="tt-feed-head">
                    <button
                      type="button"
                      className="tt-feed-task"
                      onClick={() => onOpenTask(task.id)}
                    >
                      #{task.id} {task.title}
                    </button>
                    <span className="tt-journal-type">{journalTypeLabel(entry.type)}</span>
                    <span>{ACTOR_LABELS[entry.actor]}</span>
                    <span title={formatDate(entry.time)}>{relativeTime(entry.time, now)}</span>
                  </div>
                  {entry.text && <div className="tt-feed-text">{entry.text}</div>}
                  {entry.tools_used.length > 0 && (
                    <div className="tt-journal-tools">
                      {entry.tools_used.map((tool) => (
                        <span key={tool} className="tt-journal-tool">
                          {tool}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
