import { useMemo, useState, type ReactNode } from 'react';
import {
  closestCorners,
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { arrayMove, SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import type { TaskView } from '@task-tracker/shared';
import {
  cardSortableId,
  columnDroppableId,
  sortByOrder,
  STATUS_COLUMNS,
  type Status,
} from './format';
import { CardBody, TaskCard } from './TaskCard';
import { Icon } from './ui';

/**
 * Resolve the drop target by the pointer position, not by whichever droppable
 * corner happens to be nearest: with a full Inbox and an empty Todo column the
 * nearest corners belonged to Inbox cards, so drops into the empty Todo column
 * were treated as Inbox reorders. Columns are preferred only when the pointer
 * is not over a card; a drop in the gap between columns falls back to the
 * nearest column.
 */
export const boardCollisionDetection: CollisionDetection = (args) => {
  const pointerCollisions = pointerWithin(args);
  if (pointerCollisions.length > 0) {
    const cardCollisions = pointerCollisions.filter((collision) =>
      String(collision.id).startsWith('task:'),
    );
    if (cardCollisions.length > 0) return cardCollisions;
    return pointerCollisions.filter((collision) => String(collision.id).startsWith('column:'));
  }
  return closestCorners({
    ...args,
    droppableContainers: args.droppableContainers.filter((container) =>
      String(container.id).startsWith('column:'),
    ),
  });
};

export interface BoardProps {
  tasks: TaskView[];
  waitingCounts: { review: number; blocked: number };
  selectedIds: Set<number>;
  onToggleSelect: (id: number) => void;
  onOpenTask: (id: number) => void;
  onQuickAdd: (title: string, status: Status) => Promise<void>;
  onMoveTask: (id: number, status: Status, order: number) => Promise<void>;
}

function readCollapsed(): boolean {
  try {
    return localStorage.getItem('tt-done-collapsed') === '1';
  } catch {
    return false;
  }
}

function writeCollapsed(value: boolean): void {
  try {
    localStorage.setItem('tt-done-collapsed', value ? '1' : '0');
  } catch {
    // storage may be unavailable in sandboxed frames
  }
}

function QuickAdd({
  status,
  onQuickAdd,
}: {
  status: Status;
  onQuickAdd: (title: string, status: Status) => Promise<void>;
}): ReactNode {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (): Promise<void> => {
    const title = value.trim();
    if (!title || busy) return;
    setBusy(true);
    try {
      await onQuickAdd(title, status);
      setValue('');
    } catch {
      // the parent shows the error toast; keep the typed title for a retry
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="tt-quick-add">
      <input
        value={value}
        disabled={busy}
        placeholder="+ Новая задача…"
        aria-label={`Быстро добавить задачу в ${status}`}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            void submit();
          }
          if (event.key === 'Escape') setValue('');
        }}
      />
    </div>
  );
}

function Column({
  status,
  label,
  tasks,
  collapsed,
  onToggleCollapse,
  waitingCount,
  quickAdd,
  onOpenTask,
  onQuickAdd,
  selectedIds,
  onToggleSelect,
}: {
  status: Status;
  label: string;
  tasks: TaskView[];
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  waitingCount?: number;
  quickAdd?: boolean;
  onOpenTask: (id: number) => void;
  onQuickAdd: (title: string, status: Status) => Promise<void>;
  selectedIds: Set<number>;
  onToggleSelect: (id: number) => void;
}): ReactNode {
  const { setNodeRef, isOver } = useDroppable({ id: columnDroppableId(status) });
  const sorted = sortByOrder(tasks);
  const count = tasks.length;
  if (collapsed) {
    return (
      <section
        ref={setNodeRef}
        className={`tt-column tt-column-collapsed${isOver ? ' tt-column-over' : ''}`}
        aria-label={label}
      >
        <div className="tt-column-head">
          <button
            type="button"
            className="tt-collapse-btn"
            style={{ marginLeft: 0 }}
            onClick={onToggleCollapse}
            title="Развернуть Done"
          >
            <Icon name="chevron" size={15} />
          </button>
          <span className="tt-column-title">{label}</span>
          <span className="tt-column-count">{count}</span>
        </div>
      </section>
    );
  }
  return (
    <section
      ref={setNodeRef}
      className={`tt-column${isOver ? ' tt-column-over' : ''}`}
      aria-label={label}
    >
      <div className="tt-column-head">
        <span className="tt-column-title">{label}</span>
        <span className={`tt-column-count${waitingCount ? ' tt-badge-warn' : ''}`}>
          {waitingCount ?? count}
        </span>
        {onToggleCollapse && (
          <button
            type="button"
            className="tt-collapse-btn"
            onClick={onToggleCollapse}
            title="Свернуть Done"
          >
            <Icon name="chevron" size={15} />
          </button>
        )}
      </div>
      <div className="tt-column-body">
        <SortableContext
          items={sorted.map((t) => cardSortableId(t.id))}
          strategy={verticalListSortingStrategy}
        >
          {sorted.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              onOpen={onOpenTask}
              selected={selectedIds.has(task.id)}
              onToggleSelect={onToggleSelect}
            />
          ))}
        </SortableContext>
        {sorted.length === 0 && <div className="tt-column-empty">Пусто</div>}
        {quickAdd && <QuickAdd status={status} onQuickAdd={onQuickAdd} />}
      </div>
    </section>
  );
}

export function Board({
  tasks,
  waitingCounts,
  selectedIds,
  onToggleSelect,
  onOpenTask,
  onQuickAdd,
  onMoveTask,
}: BoardProps): ReactNode {
  const [activeTask, setActiveTask] = useState<TaskView | null>(null);
  const [doneCollapsed, setDoneCollapsed] = useState(readCollapsed);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const byStatus = useMemo(() => {
    const map = new Map<Status, TaskView[]>();
    for (const column of STATUS_COLUMNS) map.set(column.status, []);
    for (const task of tasks) map.get(task.status)?.push(task);
    return map;
  }, [tasks]);

  const handleDragStart = (event: DragStartEvent): void => {
    const id = Number(String(event.active.id).replace('task:', ''));
    setActiveTask(tasks.find((t) => t.id === id) ?? null);
  };

  const handleDragEnd = (event: DragEndEvent): void => {
    const { active, over } = event;
    setActiveTask(null);
    if (!over) return;
    const activeId = Number(String(active.id).replace('task:', ''));
    const activeTaskItem = tasks.find((t) => t.id === activeId);
    if (!activeTaskItem) return;
    const overStr = String(over.id);
    let targetStatus: Status;
    let overTaskId: number | null = null;
    if (overStr.startsWith('column:')) {
      targetStatus = overStr.slice('column:'.length) as Status;
    } else {
      overTaskId = Number(overStr.replace('task:', ''));
      const overTask = tasks.find((t) => t.id === overTaskId);
      if (!overTask) return;
      targetStatus = overTask.status;
    }
    if (targetStatus === activeTaskItem.status) {
      if (overTaskId === activeId) return;
      if (overTaskId === null) {
        // dropped onto the same column background: send to the end
        const ids = sortByOrder(
          tasks.filter((t) => t.status === targetStatus && t.id !== activeId),
        );
        const last = ids[ids.length - 1];
        if (!last) return;
        const newOrder = last.order + 1000;
        if (Math.abs(activeTaskItem.order - newOrder) < 1e-9) return;
        void onMoveTask(activeId, targetStatus, newOrder);
        return;
      }
      const original = sortByOrder(tasks.filter((t) => t.status === targetStatus)).map((t) => t.id);
      const from = original.indexOf(activeId);
      const to = original.indexOf(overTaskId);
      if (from < 0 || to < 0 || from === to) return;
      const moved = arrayMove(original, from, to);
      const movedIndex = moved.indexOf(activeId);
      const without = moved.filter((id) => id !== activeId);
      const prevId = without[movedIndex - 1];
      const nextId = without[movedIndex];
      const prev = prevId !== undefined ? tasks.find((t) => t.id === prevId) : undefined;
      const next = nextId !== undefined ? tasks.find((t) => t.id === nextId) : undefined;
      const newOrder = computeOrder(prev?.order, next?.order);
      void onMoveTask(activeId, targetStatus, newOrder);
      return;
    }
    const targetList = sortByOrder(
      tasks.filter((t) => t.status === targetStatus && t.id !== activeId),
    );
    let insertIndex = targetList.length;
    if (overTaskId !== null) {
      const idx = targetList.findIndex((t) => t.id === overTaskId);
      if (idx >= 0) insertIndex = idx;
    }
    const prev = targetList[insertIndex - 1];
    const next = targetList[insertIndex];
    const newOrder = computeOrder(prev?.order, next?.order);
    void onMoveTask(activeId, targetStatus, newOrder);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={boardCollisionDetection}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveTask(null)}
    >
      <div className="tt-board">
        {STATUS_COLUMNS.map((column) => (
          <Column
            key={column.status}
            status={column.status}
            label={column.label}
            tasks={byStatus.get(column.status) ?? []}
            quickAdd={column.quickAdd}
            waitingCount={
              column.waitingBadge ? waitingCounts[column.status as 'review' | 'blocked'] : undefined
            }
            collapsed={column.collapsible ? doneCollapsed : undefined}
            onToggleCollapse={
              column.collapsible
                ? () => {
                    setDoneCollapsed((value) => {
                      writeCollapsed(!value);
                      return !value;
                    });
                  }
                : undefined
            }
            onOpenTask={onOpenTask}
            onQuickAdd={onQuickAdd}
            selectedIds={selectedIds}
            onToggleSelect={onToggleSelect}
          />
        ))}
      </div>
      <DragOverlay>
        {activeTask ? (
          <div className={`tt-card tt-card-overlay tt-priority-${activeTask.priority}`}>
            <CardBody task={activeTask} />
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function computeOrder(prevOrder: number | undefined, nextOrder: number | undefined): number {
  if (prevOrder !== undefined && nextOrder !== undefined) {
    const mid = (prevOrder + nextOrder) / 2;
    if (mid !== prevOrder && mid !== nextOrder) return mid;
    return prevOrder + 0.5;
  }
  if (prevOrder !== undefined) return prevOrder + 1000;
  if (nextOrder !== undefined) return nextOrder - 1000;
  return 1000;
}
