// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TrackerApp } from '../src/tracker/TrackerApp';
import {
  createTestTracker,
  listen,
  type RunningServer,
  type TestTracker,
} from '../../server/test/helpers';

describe('TrackerApp UI (happy-dom)', () => {
  let ctx: TestTracker;
  let server: RunningServer;

  beforeEach(async () => {
    vi.stubGlobal('EventSource', undefined);
    class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', ResizeObserverStub);
    ctx = await createTestTracker();
    server = await listen(ctx.tracker);
  });

  afterEach(async () => {
    cleanup();
    vi.unstubAllGlobals();
    await server.close();
    await ctx.cleanup();
  });

  async function seed(): Promise<void> {
    const svc = ctx.tracker.service;
    const patrol = await svc.createTaskHuman({
      title: 'Патрулирование врагов',
      description: 'Враг ходит между точками. Используй godot-mcp и проверь скриншотом.',
      priority: 'high',
      tags: ['gameplay'],
      criteria: ['ходит', 'разворачивается'],
    });
    await svc.addJournalHuman(patrol.id, { type: 'comment', text: 'Комментарий человека' });
    await svc.createTaskHuman({ title: 'Только для меня', ai_allowed: false, status: 'inbox' });
    const review = await svc.createTaskHuman({ title: 'На проверке', priority: 'normal' });
    await svc.moveTaskHuman(review.id, { status: 'review' });
  }

  function cardTitleEls(): HTMLElement[] {
    return Array.from(document.querySelectorAll<HTMLElement>('.tt-card-title'));
  }

  function cardTitles(): string[] {
    return cardTitleEls().map((el) => el.textContent ?? '');
  }

  it('renders the board with columns, cards, badges and the working panel', async () => {
    await seed();
    render(<TrackerApp apiBase={server.url} />);
    await waitFor(() => expect(cardTitles()).toContain('Патрулирование врагов'));
    expect(cardTitles()).toEqual(expect.arrayContaining(['Только для меня', 'На проверке']));
    for (const column of ['Inbox', 'Todo', 'In Progress', 'Review', 'Blocked', 'Done']) {
      expect(screen.getByLabelText(column)).toBeTruthy();
    }
    expect(screen.getByLabelText('Сейчас в работе')).toBeTruthy();
    // filter count text
    expect(screen.getByText(/Показано 3 из 3/)).toBeTruthy();
  });

  it('filters by AI access and by search text', async () => {
    await seed();
    render(<TrackerApp apiBase={server.url} />);
    await waitFor(() => expect(cardTitles()).toContain('Патрулирование врагов'));
    const aiSelect = screen.getByLabelText('Фильтр по доступу ИИ');
    fireEvent.change(aiSelect, { target: { value: 'human' } });
    await waitFor(() => expect(cardTitles()).toEqual(['Только для меня']));
    expect(screen.getByText(/Показано 1 из 3/)).toBeTruthy();
    fireEvent.change(aiSelect, { target: { value: 'ai' } });
    await waitFor(() => expect(cardTitles()).toContain('Патрулирование врагов'));
    expect(cardTitles()).not.toContain('Только для меня');

    const search = screen.getByLabelText('Поиск по задачам');
    fireEvent.change(search, { target: { value: 'врагов' } });
    await waitFor(() => expect(cardTitles()).toEqual(['Патрулирование врагов']));
  });

  it('quick-adds a task in the Todo column', async () => {
    render(<TrackerApp apiBase={server.url} />);
    await screen.findByLabelText('Быстро добавить задачу в todo');
    const input = screen.getByLabelText('Быстро добавить задачу в todo');
    fireEvent.change(input, { target: { value: 'Новая задача из UI' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(await screen.findByText('Новая задача из UI')).toBeTruthy();
    const { tasks } = await ctx.tracker.service.listTasksHuman();
    expect(tasks.map((t) => t.title)).toContain('Новая задача из UI');
    expect(tasks.find((t) => t.title === 'Новая задача из UI')?.status).toBe('todo');
  });

  it('bulk-toggles ai_allowed for selected cards', async () => {
    await seed();
    render(<TrackerApp apiBase={server.url} />);
    await waitFor(() => expect(cardTitles()).toContain('Патрулирование врагов'));
    const card = cardTitleEls()
      .find((el) => el.textContent === 'Патрулирование врагов')!
      .closest('.tt-card')!;
    fireEvent.click(card.querySelector('.tt-card-select')!);
    expect(await screen.findByText(/Выбрано карточек/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Запретить ИИ/ }));
    await waitFor(async () => {
      const view = await ctx.tracker.service.getTaskHuman(1);
      expect(view.ai_allowed).toBe(false);
    });
    // hidden from the agent after the bulk toggle
    const agentList = await ctx.tracker.service.agentListTasks({});
    expect(agentList.tasks.map((t) => t.id)).not.toContain(1);
  });

  it('opens the card window, edits and saves, and accepts a review task', async () => {
    await seed();
    render(<TrackerApp apiBase={server.url} />);
    await waitFor(() => expect(cardTitles()).toContain('Патрулирование врагов'));
    fireEvent.click(cardTitleEls().find((el) => el.textContent === 'Патрулирование врагов')!);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Враг ходит между точками');
    expect(dialog.textContent).toContain('Комментарий человека');
    // tool/skill hints live directly in the task description (постановка задачи)
    expect(dialog.textContent).toContain('Используй godot-mcp и проверь скриншотом.');
    expect(dialog.textContent).not.toContain('Подсказки по инструментам');

    // human can delete their own journal entry (e.g. a mistaken comment)
    const originalConfirm = window.confirm;
    window.confirm = () => true;
    fireEvent.click(screen.getByRole('button', { name: 'Удалить запись журнала №1' }));
    await waitFor(async () => {
      const view = await ctx.tracker.service.getTaskHuman(1);
      expect(view.journal).toHaveLength(0);
    });
    await waitFor(() =>
      expect(screen.getByRole('dialog').textContent).not.toContain('Комментарий человека'),
    );
    window.confirm = originalConfirm;

    const titleInput = screen.getByLabelText('Заголовок задачи');
    fireEvent.change(titleInput, { target: { value: 'Патрулирование врагов v2' } });
    fireEvent.click(screen.getAllByRole('button', { name: /Сохранить/ })[0]);
    await waitFor(async () => {
      const view = await ctx.tracker.service.getTaskHuman(1);
      expect(view.title).toBe('Патрулирование врагов v2');
    });

    // close modal and accept the review task
    const closeButtons = screen.getAllByRole('button', { name: 'Закрыть' });
    fireEvent.click(closeButtons[closeButtons.length - 1]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(cardTitleEls().find((el) => el.textContent === 'На проверке')!);
    await screen.findByText('Задача на проверке');
    fireEvent.click(screen.getByRole('button', { name: /Принять/ }));
    await waitFor(async () => {
      const view = await ctx.tracker.service.getTaskHuman(3);
      expect(view.status).toBe('done');
    });
  });

  it('has no tools registry tab and no automatic task generation', async () => {
    const { tasks } = await ctx.tracker.service.listTasksHuman();
    expect(tasks).toEqual([]);
    const files = await fs.readdir(path.join(ctx.tasksDir, 'items'));
    expect(files).toEqual([]);
    const entries = await fs.readdir(ctx.tasksDir);
    expect(entries).not.toContain('recurring.yaml');
    expect(entries).not.toContain('tools-snapshot.json');
    expect(entries).not.toContain('tools-config.yaml');

    render(<TrackerApp apiBase={server.url} />);
    await screen.findByText(/Показано 0 из 0/);
    expect(screen.queryByRole('tab', { name: /Инструменты/ })).toBeNull();
  });

  it('shows hidden-file errors and the offline screen', async () => {
    await seed();
    const broken = path.join(ctx.tasksDir, 'items', '900-broken.md');
    await fs.writeFile(broken, '---\nid: 900\ntitle: Сломанная\n---\n');
    render(<TrackerApp apiBase={server.url} />);
    expect(await screen.findByText(/Файлы задач с ошибками/)).toBeTruthy();
    expect(await screen.findByText(/items\/900-broken\.md/)).toBeTruthy();

    cleanup();
    render(<TrackerApp apiBase="http://127.0.0.1:1" />);
    expect(await screen.findByText('Нет связи с сервером трекера')).toBeTruthy();
  });

  it('hands a todo task to the agent from the card window with an editable prompt and preset', async () => {
    await seed();
    const calls: Array<Record<string, any>> = [];
    const onHandToAgent = vi.fn(async (request: Record<string, any>) => {
      calls.push(request);
    });
    render(<TrackerApp apiBase={server.url} onHandToAgent={onHandToAgent} />);
    await waitFor(() => expect(cardTitles()).toContain('Патрулирование врагов'));
    fireEvent.click(cardTitleEls().find((el) => el.textContent === 'Патрулирование врагов')!);
    await screen.findByRole('dialog', { name: 'Задача #1' });
    const handoffButton = screen.getByRole('button', {
      name: /Отдать агенту/,
    }) as HTMLButtonElement;
    expect(handoffButton.disabled).toBe(false);
    fireEvent.click(handoffButton);
    await screen.findByRole('dialog', { name: 'Отдать задачу агенту' });
    const preview = screen.getByTestId('handoff-preview');
    expect(preview.textContent).toContain('claim_task(id=1');
    expect(preview.textContent).toContain('add_criterion(id=1');
    expect(preview.textContent).toContain('block_task(id=1');
    expect(preview.textContent).toContain('needs-decision');
    expect(preview.textContent).toContain('workspace: default');
    expect(preview.textContent).toContain('Патрулирование врагов');

    const template = screen.getByLabelText(/Шаблон промпта/) as HTMLTextAreaElement;
    fireEvent.change(template, {
      target: { value: 'Шаблон {{workspace}}: {{title}} (#{{taskId}})' },
    });
    expect(screen.getByTestId('handoff-preview').textContent).toBe(
      'Шаблон default: Патрулирование врагов (#1)',
    );
    fireEvent.change(screen.getByLabelText('Пресет агента (необязательно)'), {
      target: { value: 'standard' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Открыть сессию/ }));
    await waitFor(() => expect(onHandToAgent).toHaveBeenCalledTimes(1));
    expect(calls[0]).toMatchObject({
      prompt: 'Шаблон default: Патрулирование врагов (#1)',
      agentPreset: 'standard',
    });
    expect(calls[0].workspace.id).toBe('default');
    expect(calls[0].task.id).toBe(1);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Отдать задачу агенту' })).toBeNull(),
    );
  });

  it('disables handing tasks hidden from AI or when another task is already in progress', async () => {
    const svc = ctx.tracker.service;
    await svc.createTaskHuman({ title: 'Скрытая', ai_allowed: false, status: 'todo' });
    await svc.createTaskHuman({ title: 'Целевая', status: 'todo' });
    const running = await svc.createTaskHuman({ title: 'В работе', status: 'todo' });
    await svc.moveTaskHuman(running.id, { status: 'in_progress' });
    const onHandToAgent = vi.fn(async () => {});
    const onHandBatchToAgent = vi.fn(async () => {});
    render(
      <TrackerApp
        apiBase={server.url}
        onHandToAgent={onHandToAgent}
        onHandBatchToAgent={onHandBatchToAgent}
      />,
    );
    await waitFor(() => expect(cardTitles()).toContain('Целевая'));

    const batchBlocked = screen.getByRole('button', {
      name: /Отдать все из Todo/,
    }) as HTMLButtonElement;
    expect(batchBlocked.textContent).toContain('(1)');
    expect(batchBlocked.disabled).toBe(true);
    expect(batchBlocked.title).toContain('В workspace уже есть задача в работе');

    fireEvent.click(cardTitleEls().find((el) => el.textContent === 'Целевая')!);
    await screen.findByRole('dialog');
    const blocked = screen.getByRole('button', { name: /Отдать агенту/ }) as HTMLButtonElement;
    expect(blocked.disabled).toBe(true);
    expect(screen.getByText(/В workspace уже есть задача в работе/)).toBeTruthy();
    const close = screen.getAllByRole('button', { name: 'Закрыть' });
    fireEvent.click(close[close.length - 1]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(cardTitleEls().find((el) => el.textContent === 'Скрытая')!);
    await screen.findByRole('dialog');
    const hiddenButton = screen.getByRole('button', {
      name: /Отдать агенту/,
    }) as HTMLButtonElement;
    expect(hiddenButton.disabled).toBe(true);
    expect(screen.getByText(/закрыта от ИИ/)).toBeTruthy();
    expect(onHandToAgent).not.toHaveBeenCalled();
    expect(onHandBatchToAgent).not.toHaveBeenCalled();
  });

  it('shows no handoff action in the standalone web UI (no DSH integration)', async () => {
    await seed();
    render(<TrackerApp apiBase={server.url} />);
    await waitFor(() => expect(cardTitles()).toContain('Патрулирование врагов'));
    fireEvent.click(cardTitleEls().find((el) => el.textContent === 'Патрулирование врагов')!);
    await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: /Отдать агенту/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Отдать все из Todo/ })).toBeNull();
  });

  it('hands all AI-visible Todo tasks to one agent session with an editable batch prompt', async () => {
    await seed();
    const svc = ctx.tracker.service;
    await svc.createTaskHuman({ title: 'Скрытая в Todo', ai_allowed: false, status: 'todo' });
    const critical = await svc.createTaskHuman({
      title: 'Критичная в Todo',
      priority: 'critical',
      status: 'todo',
      tags: ['ui'],
    });
    const calls: Array<Record<string, any>> = [];
    const onHandBatchToAgent = vi.fn(async (request: Record<string, any>) => {
      calls.push(request);
    });
    render(<TrackerApp apiBase={server.url} onHandBatchToAgent={onHandBatchToAgent} />);
    await waitFor(() => expect(cardTitles()).toContain('Критичная в Todo'));

    const batchButton = screen.getByRole('button', {
      name: /Отдать все из Todo/,
    }) as HTMLButtonElement;
    expect(batchButton.textContent).toContain('(2)');
    expect(batchButton.disabled).toBe(false);
    fireEvent.click(batchButton);

    await screen.findByRole('dialog', { name: 'Отдать агенту все задачи из Todo' });
    const preview = screen.getByTestId('batch-handoff-preview');
    expect(preview.textContent).toContain('Начинай (workspace: default)');
    expect(preview.textContent).toContain('2 шт.');
    expect(preview.textContent).toContain('claim_task');
    expect(preview.textContent).toContain('add_criterion');
    expect(preview.textContent).toContain('block_task');
    expect(preview.textContent).toContain('needs-decision');
    const criticalIndex = preview.textContent!.indexOf(
      `#${critical.id} [critical] «Критичная в Todo»`,
    );
    const patrolIndex = preview.textContent!.indexOf('#1 [high] «Патрулирование врагов»');
    expect(criticalIndex).toBeGreaterThanOrEqual(0);
    expect(patrolIndex).toBeGreaterThan(criticalIndex);
    expect(preview.textContent).not.toContain('Скрытая в Todo');
    expect(screen.getByTestId('batch-handoff-hidden-note').textContent).toContain('1');

    fireEvent.change(screen.getByLabelText(/Шаблон промпта/), {
      target: { value: 'Пакет {{workspace}} ({{count}}):\n{{tasks}}' },
    });
    expect(screen.getByTestId('batch-handoff-preview').textContent).toBe(
      `Пакет default (2):\n1. #${critical.id} [critical] «Критичная в Todo»\n2. #1 [high] «Патрулирование врагов»`,
    );
    fireEvent.change(screen.getByLabelText('Пресет агента (необязательно)'), {
      target: { value: 'chat' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Открыть сессию/ }));
    await waitFor(() => expect(onHandBatchToAgent).toHaveBeenCalledTimes(1));
    expect(calls[0].prompt).toBe(
      `Пакет default (2):\n1. #${critical.id} [critical] «Критичная в Todo»\n2. #1 [high] «Патрулирование врагов»`,
    );
    expect(calls[0].agentPreset).toBe('chat');
    expect(calls[0].workspace.id).toBe('default');
    expect(calls[0].tasks.map((t: any) => t.id)).toEqual([critical.id, 1]);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Отдать агенту все задачи из Todo' })).toBeNull(),
    );
  });

  it('disables batch handoff when Todo has no tasks available to AI', async () => {
    await ctx.tracker.service.createTaskHuman({
      title: 'Скрытая в Todo',
      ai_allowed: false,
      status: 'todo',
    });
    const onHandBatchToAgent = vi.fn(async () => {});
    render(<TrackerApp apiBase={server.url} onHandBatchToAgent={onHandBatchToAgent} />);
    await waitFor(() => expect(cardTitles()).toContain('Скрытая в Todo'));
    const batchButton = screen.getByRole('button', {
      name: /Отдать все из Todo/,
    }) as HTMLButtonElement;
    expect(batchButton.disabled).toBe(true);
    expect(batchButton.title).toContain('В Todo нет задач, доступных ИИ');
    expect(batchButton.textContent).toContain('(0)');
    expect(onHandBatchToAgent).not.toHaveBeenCalled();
  });
});
