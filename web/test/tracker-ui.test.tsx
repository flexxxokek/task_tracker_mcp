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

const SNAPSHOT = {
  schema_version: 1,
  generated_at: new Date().toISOString(),
  generated_by: 'vitest',
  items: [
    { name: 'godot-mcp', type: 'mcp', description: 'Сцены', status: 'available', tools: ['run'] },
    { name: 'gdscript-style', type: 'skill', description: 'Стиль', status: 'available' },
  ],
};

const CONFIG_YAML = `tools:
  godot-mcp:
    mode: recommend
    note: Нужно для проверки
  blender-pipeline:
    mode: avoid
    note: Нет в снимке
tag_rules:
  ui:
    - godot-mcp
`;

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
    await fs.writeFile(
      path.join(ctx.tasksDir, 'tools-snapshot.json'),
      JSON.stringify(SNAPSHOT, null, 2),
    );
    await fs.writeFile(path.join(ctx.tasksDir, 'tools-config.yaml'), CONFIG_YAML);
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
      description: 'Враг ходит между точками',
      priority: 'high',
      tags: ['gameplay'],
      criteria: ['ходит', 'разворачивается'],
      tool_hints: { 'godot-mcp': { mode: 'recommend', required: true } },
      tool_hint_note: 'Проверь скриншотом',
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
    expect(dialog.textContent).toContain('Подсказки по инструментам');
    expect(dialog.textContent).toContain('Проверь скриншотом');
    // tool hints rows include snapshot tools and required checkbox for godot-mcp
    expect(dialog.textContent).toContain('godot-mcp');
    expect(dialog.textContent).toContain('blender-pipeline');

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

  it('shows the tools registry page and saves config edits', async () => {
    await seed();
    render(<TrackerApp apiBase={server.url} />);
    await waitFor(() => expect(cardTitles()).toContain('Патрулирование врагов'));
    fireEvent.click(screen.getByRole('tab', { name: /Инструменты/ }));
    await screen.findByText('Снимок инструментов');
    expect(screen.getAllByText('godot-mcp').length).toBeGreaterThan(0);
    expect(screen.getByText('Нет в снимке')).toBeTruthy();
    expect(screen.getAllByText('blender-pipeline').length).toBeGreaterThan(0);
    expect(screen.getByText('Повторяющиеся задачи')).toBeTruthy();
    expect(screen.getAllByText(/Обновить снимок инструментов/).length).toBeGreaterThan(0);

    // set a mode for a snapshot tool that has no config yet
    const styleModeSelect = screen.getByLabelText('Режим gdscript-style');
    fireEvent.change(styleModeSelect, { target: { value: 'recommend' } });
    fireEvent.click(screen.getAllByRole('button', { name: /Сохранить настройки/ })[0]);
    await waitFor(async () => {
      const overview = await ctx.tracker.service.getToolsOverviewHuman();
      expect(overview.config.tools['gdscript-style']).toEqual({ mode: 'recommend', note: '' });
    });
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
    render(<TrackerApp apiBase={server.url} onHandToAgent={onHandToAgent} />);
    await waitFor(() => expect(cardTitles()).toContain('Целевая'));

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
  });

  it('shows no handoff action in the standalone web UI (no DSH integration)', async () => {
    await seed();
    render(<TrackerApp apiBase={server.url} />);
    await waitFor(() => expect(cardTitles()).toContain('Патрулирование врагов'));
    fireEvent.click(cardTitleEls().find((el) => el.textContent === 'Патрулирование врагов')!);
    await screen.findByRole('dialog');
    expect(screen.queryByRole('button', { name: /Отдать агенту/ })).toBeNull();
  });
});
