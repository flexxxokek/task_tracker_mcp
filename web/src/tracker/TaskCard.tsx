import type { ReactNode } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { TaskView } from '@task-tracker/shared';
import { cardSortableId, criteriaProgress, priorityLabel } from './format';
import { Icon } from './ui';

export function CardBody({ task }: { task: TaskView }): ReactNode {
  const progress = criteriaProgress(task.criteria);
  const progressDone = progress.total > 0 && progress.checked === progress.total;
  const priorityClass =
    task.priority === 'critical'
      ? 'tt-priority-critical'
      : task.priority === 'high'
        ? 'tt-priority-high'
        : task.priority === 'low'
          ? 'tt-priority-low'
          : 'tt-priority-normal';
  return (
    <div className={`tt-card-inner ${priorityClass}`}>
      <div className="tt-card-title">{task.title}</div>
      {task.tags.length > 0 && (
        <div className="tt-card-tags">
          {task.tags.map((tag) => (
            <span key={tag} className="tt-tag">
              {tag}
            </span>
          ))}
        </div>
      )}
      <div className="tt-card-meta">
        <span className="tt-meta-item">#{task.id}</span>
        <span className="tt-meta-item" title={`Приоритет: ${priorityLabel(task.priority)}`}>
          {priorityLabel(task.priority)}
        </span>
        {progress.total > 0 && (
          <span
            className={`tt-meta-item${progressDone ? ' tt-progress-done' : ''}`}
            title="Прогресс по критериям готовности"
          >
            <Icon name="check" size={12} />
            {progress.checked}/{progress.total}
          </span>
        )}
        {task.ai_allowed ? (
          <span className="tt-meta-item tt-ai-on" title="Может выполнять ИИ">
            <Icon name="robot" size={13} />
            AI
          </span>
        ) : (
          <span className="tt-meta-item tt-ai-off" title="Только для человека (ИИ не видит задачу)">
            <Icon name="lock" size={12} />
          </span>
        )}
        {task.created_by === 'agent' && (
          <span className="tt-meta-item tt-agent-mark" title="Создано агентом">
            <Icon name="spark" size={12} />
          </span>
        )}
        {task.attachments.length > 0 && (
          <span className="tt-meta-item" title="Вложения">
            <Icon name="paperclip" size={12} />
            {task.attachments.length}
          </span>
        )}
        {task.recurring_key && (
          <span className="tt-meta-item" title={`Повторяющаяся задача: ${task.recurring_key}`}>
            <Icon name="clock" size={12} />
          </span>
        )}
        {task.warnings.length > 0 && (
          <span className="tt-meta-item tt-warn-icon" title={task.warnings.join(' ')}>
            <Icon name="warning" size={12} />
          </span>
        )}
      </div>
    </div>
  );
}

export function TaskCard({
  task,
  onOpen,
  selected,
  onToggleSelect,
}: {
  task: TaskView;
  onOpen: (id: number) => void;
  selected: boolean;
  onToggleSelect: (id: number) => void;
}): ReactNode {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: cardSortableId(task.id),
    data: { taskId: task.id },
  });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`tt-card ${isDragging ? 'tt-card-dragging' : ''}`}
      onClick={() => onOpen(task.id)}
      {...attributes}
      {...listeners}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen(task.id);
        }
      }}
    >
      <input
        type="checkbox"
        className="tt-card-select"
        checked={selected}
        aria-label={`Выбрать задачу #${task.id}`}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        onChange={() => onToggleSelect(task.id)}
      />
      <CardBody task={task} />
    </div>
  );
}
