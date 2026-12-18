import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestTracker, type TestTracker } from './helpers.js';

const START = new Date('2026-12-18T10:00:00.000Z');

describe('recurring scheduler', () => {
  let ctx: TestTracker;
  let current: Date;
  const svc = () => ctx.tracker.service;

  beforeEach(async () => {
    current = new Date(START);
    ctx = await createTestTracker({}, { now: () => current, schedulerEnabled: true });
  });
  afterEach(async () => {
    await ctx.cleanup();
  });

  it('creates the built-in daily tools-snapshot task at startup', async () => {
    const { tasks } = await svc().listTasksHuman();
    expect(tasks).toHaveLength(1);
    const task = tasks[0];
    expect(task.title).toBe('Обновить снимок инструментов');
    expect(task.status).toBe('todo');
    expect(task.priority).toBe('high');
    expect(task.tags).toEqual(['system']);
    expect(task.ai_allowed).toBe(true);
    expect(task.created_by).toBe('agent');
    expect(task.recurring_key).toBe('tools-snapshot-daily');
    expect(task.description).toContain('tasks/tools-snapshot.json');
    expect(task.description).toContain('validate_tools_snapshot');
    expect(task.description).toContain('"schema_version": 1');
    expect(task.description).toContain('generated_at');
    expect(task.criteria.length).toBeGreaterThan(0);
  });

  it('does not create a duplicate while a card is open', async () => {
    expect(await ctx.tracker.scheduler.checkOnce()).toEqual([]);
    current = new Date(START.getTime() + 48 * 3_600_000);
    expect(await ctx.tracker.scheduler.checkOnce()).toEqual([]);
    const { tasks } = await svc().listTasksHuman();
    expect(tasks).toHaveLength(1);
  });

  it('creates one new task per day after the previous one is done', async () => {
    const [first] = (await svc().listTasksHuman()).tasks;
    await svc().moveTaskHuman(first.id, { status: 'done' });
    // same day: not due yet
    current = new Date(START.getTime() + 23 * 3_600_000);
    expect(await ctx.tracker.scheduler.checkOnce()).toEqual([]);
    // after 24h: due
    current = new Date(START.getTime() + 25 * 3_600_000);
    const created = await ctx.tracker.scheduler.checkOnce();
    expect(created).toHaveLength(1);
    expect(await ctx.tracker.scheduler.checkOnce()).toEqual([]);
    const { tasks } = await svc().listTasksHuman();
    expect(tasks).toHaveLength(2);
    const second = tasks.find((t) => t.id === created[0]);
    expect(second?.status).toBe('todo');
    expect(second?.recurring_key).toBe('tools-snapshot-daily');
  });

  it('does not accumulate missed periods', async () => {
    const [first] = (await svc().listTasksHuman()).tasks;
    await svc().moveTaskHuman(first.id, { status: 'done' });
    // server was off for 10 days
    current = new Date(START.getTime() + 10 * 24 * 3_600_000);
    const created = await ctx.tracker.scheduler.checkOnce();
    expect(created).toHaveLength(1);
    expect(await ctx.tracker.scheduler.checkOnce()).toEqual([]);
    const { tasks } = await svc().listTasksHuman();
    expect(tasks.filter((t) => t.status !== 'done')).toHaveLength(1);
  });

  it('loads custom templates from recurring.yaml', async () => {
    await fs.writeFile(
      path.join(ctx.tasksDir, 'recurring.yaml'),
      `templates:
  - key: weekly-review
    title: Еженедельный обзор бэклога
    description: Проверь задачи без движения.
    every: weekly
    tags: [process]
    priority: low
    ai_allowed: false
    criteria:
      - Обзор сделан
  - key: disabled-one
    title: Отключённый шаблон
    every: daily
    enabled: false
`,
    );
    const created = await ctx.tracker.scheduler.checkOnce();
    expect(created).toHaveLength(1);
    const task = await svc().getTaskHuman(created[0]);
    expect(task.title).toBe('Еженедельный обзор бэклога');
    expect(task.status).toBe('todo');
    expect(task.priority).toBe('low');
    expect(task.tags).toEqual(['process']);
    expect(task.ai_allowed).toBe(false);
    expect(task.recurring_key).toBe('weekly-review');
    expect(task.criteria).toEqual([{ text: 'Обзор сделан', checked: false }]);
    // hidden from agent
    await expect(svc().agentGetTask({ id: task.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    // not recreated before a week passes
    current = new Date(current.getTime() + 2 * 24 * 3_600_000);
    expect(await ctx.tracker.scheduler.checkOnce()).toEqual([]);
    // done + week passed → recreated
    await svc().moveTaskHuman(task.id, { status: 'done' });
    current = new Date(current.getTime() + 6 * 24 * 3_600_000);
    const again = await ctx.tracker.scheduler.checkOnce();
    expect(again).toHaveLength(1);
    const status = await ctx.tracker.scheduler.getStatus();
    expect(status.templates.map((t) => t.key).sort()).toEqual([
      'disabled-one',
      'tools-snapshot-daily',
      'weekly-review',
    ]);
    const builtin = status.templates.find((t) => t.key === 'tools-snapshot-daily');
    expect(builtin?.builtin).toBe(true);
    expect(status.templates.find((t) => t.key === 'weekly-review')?.builtin).toBe(false);
    expect(status.templates.find((t) => t.key === 'disabled-one')?.enabled).toBe(false);
  });

  it('reports invalid recurring.yaml and still runs the built-in template', async () => {
    await fs.writeFile(
      path.join(ctx.tasksDir, 'recurring.yaml'),
      'templates:\n  - key: bad key!\n',
    );
    const status = await ctx.tracker.scheduler.getStatus();
    expect(status.errors.length).toBeGreaterThan(0);
    expect(status.templates.map((t) => t.key)).toContain('tools-snapshot-daily');
    expect(status.running).toBe(true);
    expect(status.last_check_at).toBeTruthy();
    expect(status.next_check_at).toBeTruthy();
  });

  it('exposes scheduler status with due flags and open task ids', async () => {
    const status = await ctx.tracker.scheduler.getStatus();
    const builtin = status.templates.find((t) => t.key === 'tools-snapshot-daily');
    expect(builtin?.open_task_id).toBe(1);
    expect(builtin?.due).toBe(false);
    await svc().moveTaskHuman(1, { status: 'done' });
    current = new Date(START.getTime() + 25 * 3_600_000);
    const status2 = await ctx.tracker.scheduler.getStatus();
    const builtin2 = status2.templates.find((t) => t.key === 'tools-snapshot-daily');
    expect(builtin2?.open_task_id).toBeNull();
    expect(builtin2?.due).toBe(true);
  });
});
