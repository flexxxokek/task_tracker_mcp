import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createTestTracker, waitFor, type TestTracker } from './helpers.js';
import type { StoreEvent } from '../src/storage/store.js';

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

describe('storage and watcher', () => {
  let ctx: TestTracker;
  const svc = () => ctx.tracker.service;

  beforeEach(async () => {
    ctx = await createTestTracker();
  });
  afterEach(async () => {
    await ctx.cleanup();
  });

  it('picks up manual file edits within a second and emits task.updated', async () => {
    const task = await svc().createTaskHuman({ title: 'До правки' });
    const events: StoreEvent[] = [];
    ctx.tracker.store.onEvent((e) => events.push(e));
    const file = path.join(ctx.tasksDir, 'items', task.fileName);
    const raw = await fs.readFile(file, 'utf8');
    const edited = raw
      .replace('title: До правки', 'title: После правки')
      .replace('status: todo', 'status: review')
      .replace('priority: normal', 'priority: high');
    const started = Date.now();
    await fs.writeFile(file, edited);
    await waitFor(
      () =>
        events.some(
          (e) => e.type === 'task.updated' && e.task.frontmatter.title === 'После правки',
        ),
      1500,
    );
    expect(Date.now() - started).toBeLessThan(1500);
    const view = await svc().getTaskHuman(task.id);
    expect(view.title).toBe('После правки');
    expect(view.status).toBe('review');
    expect(view.priority).toBe('high');
  });

  it('shows invalid files in the UI, never serves them to the agent and never overwrites them', async () => {
    const broken = '---\nid: 777\ntitle: Сломанная\nstatus: todo\ncreated_by: human\n---\n';
    const brokenPath = path.join(ctx.tasksDir, 'items', '777-broken.md');
    await fs.writeFile(brokenPath, broken);
    await waitFor(async () => (await svc().listTasksHuman()).invalid.length === 1);
    const list = await svc().listTasksHuman();
    expect(list.tasks).toHaveLength(0);
    expect(list.invalid[0]).toMatchObject({ fileName: '777-broken.md', folder: 'items' });
    expect(list.invalid[0].error.length).toBeGreaterThan(0);

    // agent does not see the file
    const agentList = await svc().agentListTasks({});
    expect(agentList.tasks).toHaveLength(0);
    await expect(svc().agentGetTask({ id: 777 })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // an unrelated write must not touch the invalid file
    await svc().createTaskHuman({ title: 'Нормальная' });
    await svc().createTaskHuman({ title: 'Ещё одна' });
    await svc().deleteTaskHuman(2);
    expect(await fs.readFile(brokenPath, 'utf8')).toBe(broken);

    // fixing the file makes it appear
    const fixed = broken
      .replace('---\n', '')
      .replace(
        'title: Сломанная',
        'title: Исправленная\ncreated_at: 2026-12-18T10:00:00Z\nupdated_at: 2026-12-18T10:00:00Z',
      );
    // Build a valid file from scratch to avoid depending on string surgery above.
    const valid = `---
id: 777
title: Исправленная
status: todo
created_by: human
created_at: 2026-12-18T10:00:00Z
updated_at: 2026-12-18T10:00:00Z
---
`;
    void fixed;
    await fs.writeFile(brokenPath, valid);
    await waitFor(async () => (await svc().listTasksHuman()).invalid.length === 0);
    const after = await svc().getTaskHuman(777);
    expect(after.title).toBe('Исправленная');
  });

  it('detects duplicated ids after a merge and refuses to serve them until fixed', async () => {
    const task = await svc().createTaskHuman({ title: 'Первая' });
    const file = path.join(ctx.tasksDir, 'items', task.fileName);
    const copy = path.join(ctx.tasksDir, 'items', '001-merged-copy.md');
    await fs.copyFile(file, copy);
    await waitFor(async () => (await svc().listTasksHuman()).invalid.length === 2);
    let list = await svc().listTasksHuman();
    expect(list.tasks).toHaveLength(0);
    expect(list.invalid.map((i) => i.fileName).sort()).toEqual(
      [task.fileName, '001-merged-copy.md'].sort(),
    );
    expect(list.invalid[0].error).toContain('Дублируется id=1');
    expect(list.invalid[1].error).toContain('Дублируется id=1');
    await expect(svc().getTaskHuman(1)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await svc().agentListTasks({})).tasks).toHaveLength(0);
    await expect(svc().agentGetTask({ id: 1 })).rejects.toMatchObject({ code: 'NOT_FOUND' });

    // new ids skip the conflicting id: max(id)+1 = 2
    const next = await svc().createTaskHuman({ title: 'Следующая' });
    expect(next.id).toBe(2);

    // fix the copy's id manually
    const content = await fs.readFile(copy, 'utf8');
    await fs.writeFile(copy, content.replace('id: 1\n', 'id: 10\n'));
    await waitFor(async () => (await svc().listTasksHuman()).invalid.length === 0);
    list = await svc().listTasksHuman();
    expect(list.tasks.map((t) => t.id).sort((a, b) => a - b)).toEqual([1, 2, 10]);
  });

  it('ignores its own writes in the watcher (no duplicate events)', async () => {
    const events: StoreEvent[] = [];
    ctx.tracker.store.onEvent((e) => events.push(e));
    const task = await svc().createTaskHuman({ title: 'Своя запись' });
    await svc().updateTaskHuman(task.id, { title: 'Своя запись 2' });
    await sleep(350);
    expect(events.filter((e) => e.type === 'task.created')).toHaveLength(1);
    expect(events.filter((e) => e.type === 'task.updated')).toHaveLength(1);
    expect(events.filter((e) => e.type === 'task.deleted')).toHaveLength(0);
  });

  it('writes files atomically (no temp files remain)', async () => {
    const task = await svc().createTaskHuman({ title: 'Атомарность' });
    await svc().updateTaskHuman(task.id, { description: 'Новое описание' });
    const files = await fs.readdir(path.join(ctx.tasksDir, 'items'));
    expect(files.filter((f) => f.endsWith('.tmp'))).toEqual([]);
    expect(files).toHaveLength(1);
    const raw = await fs.readFile(path.join(ctx.tasksDir, 'items', task.fileName), 'utf8');
    expect(raw).toContain('Новое описание');
    expect(raw.replace(/\r\n/g, '\n')).toBe(raw);
  });

  it('supports a tasks dir outside the project dir', async () => {
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'tracker-outside-'));
    await ctx.cleanup();
    ctx = await createTestTracker({ tasksDir: outside });
    const task = await svc().createTaskHuman({ title: 'Внешние задачи' });
    const files = await fs.readdir(path.join(outside, 'items'));
    expect(files).toEqual([task.fileName]);
    const shot = path.join(ctx.projectDir, 'shot.png');
    await fs.writeFile(shot, Buffer.from([1, 2, 3]));
    const attached = await svc().agentAttach({ id: task.id, path: 'shot.png' });
    expect(attached.path).toBe(`attachments/${task.id}/shot.png`);
    await ctx.cleanup();
    await fs.rm(outside, { recursive: true, force: true });
    // create a fresh tracker so afterEach cleanup has something valid to stop
    ctx = await createTestTracker();
  });
});
