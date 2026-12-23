import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestTracker, type TestTracker } from './helpers.js';
import { TrackerError } from '../src/errors.js';

describe('tracker core rules', () => {
  let ctx: TestTracker;
  const svc = () => ctx.tracker.service;

  beforeEach(async () => {
    ctx = await createTestTracker();
  });
  afterEach(async () => {
    await ctx.cleanup();
  });

  it('creates tasks for humans in todo by default and in inbox on request', async () => {
    const a = await svc().createTaskHuman({ title: 'Обычная задача' });
    expect(a.status).toBe('todo');
    expect(a.created_by).toBe('human');
    expect(a.ai_allowed).toBe(true);
    expect(a.fileName).toMatch(/^001-.+\.md$/);
    const b = await svc().createTaskHuman({ title: 'В Inbox', status: 'inbox' });
    expect(b.status).toBe('inbox');
    const files = await fs.readdir(path.join(ctx.tasksDir, 'items'));
    expect(files).toHaveLength(2);
  });

  it('hides ai_allowed=false tasks from every agent operation with the same not-found error', async () => {
    await svc().createTaskHuman({ title: 'Видимая', status: 'todo' });
    const hidden = await svc().createTaskHuman({
      title: 'Секретная',
      status: 'todo',
      ai_allowed: false,
    });

    const list = await svc().agentListTasks({});
    expect(list.tasks.map((t) => t.title)).toEqual(['Видимая']);

    const claim = await svc().agentClaimNext({});
    expect(claim.claimed).toBe(true);
    expect(claim.task?.id).not.toBe(hidden.id);

    const hiddenErr = await svc()
      .agentGetTask({ id: hidden.id })
      .catch((e: unknown) => e);
    const missingErr = await svc()
      .agentGetTask({ id: 9999 })
      .catch((e: unknown) => e);
    expect(hiddenErr).toBeInstanceOf(TrackerError);
    expect(missingErr).toBeInstanceOf(TrackerError);
    const normalizeId = (message: string): string => message.replace(/\d+/g, '<id>');
    expect(normalizeId((hiddenErr as TrackerError).message)).toBe(
      normalizeId((missingErr as TrackerError).message),
    );
    expect((hiddenErr as TrackerError).code).toBe((missingErr as TrackerError).code);
    expect((hiddenErr as TrackerError).status).toBe((missingErr as TrackerError).status);

    for (const call of [
      () => svc().agentAddNote({ id: hidden.id, text: 'x' }),
      () => svc().agentCheckCriterion({ id: hidden.id, index: 1 }),
      () => svc().agentAttach({ id: hidden.id, path: 'x.png' }),
      () => svc().agentSubmitForReview({ id: hidden.id, summary: 'x' }),
      () => svc().agentBlockTask({ id: hidden.id, question: 'x' }),
    ]) {
      const err = await call().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(TrackerError);
      expect((err as TrackerError).code).toBe('NOT_FOUND');
      expect((err as TrackerError).message).toBe(
        (missingErr as TrackerError).message.replace('9999', String(hidden.id)),
      );
    }

    // create_task duplicate search also ignores hidden tasks
    const created = await svc().agentCreateTask({ title: 'Секретная' });
    expect(created.created).toBe(true);
  });

  it('claims tasks in priority, order, id order and only one at a time', async () => {
    const low = await svc().createTaskHuman({ title: 'Низкий', priority: 'low' });
    const normal = await svc().createTaskHuman({ title: 'Обычный', priority: 'normal' });
    const highLate = await svc().createTaskHuman({ title: 'Высокий позже', priority: 'high' });
    await svc().moveTaskHuman(highLate.id, { status: 'todo', order: 2000 });
    const highEarly = await svc().createTaskHuman({ title: 'Высокий раньше', priority: 'high' });
    await svc().moveTaskHuman(highEarly.id, { status: 'todo', order: 500 });
    const critical = await svc().createTaskHuman({ title: 'Критичный', priority: 'critical' });

    const first = await svc().agentClaimNext({});
    expect(first.claimed).toBe(true);
    expect(first.task?.id).toBe(critical.id);
    expect(first.task?.status).toBe('in_progress');

    const second = await svc().agentClaimNext({});
    expect(second.claimed).toBe(false);
    expect(second.reason).toBe('already_in_progress');
    expect(second.message).toContain(String(critical.id));

    // finish current → next claim must be the other high priority task
    await svc().agentSubmitForReview({ id: critical.id, summary: 'готово' });
    const third = await svc().agentClaimNext({});
    expect(third.task?.id).toBe(highEarly.id);
    await svc().agentSubmitForReview({ id: highEarly.id, summary: 'готово' });
    const fourth = await svc().agentClaimNext({});
    expect(fourth.task?.id).toBe(highLate.id);
    await svc().agentBlockTask({ id: highLate.id, question: '?' });
    const fifth = await svc().agentClaimNext({});
    expect(fifth.task?.id).toBe(normal.id);
    await svc().agentSubmitForReview({ id: normal.id, summary: 'ok' });
    const sixth = await svc().agentClaimNext({ tag: 'нет-такого-тега' });
    expect(sixth.claimed).toBe(false);
    expect(sixth.reason).toBe('no_tasks');
    const seventh = await svc().agentClaimNext({});
    expect(seventh.task?.id).toBe(low.id);
  });

  it('claim_task takes a specific todo task by id and respects the one-in-progress rule', async () => {
    const low = await svc().createTaskHuman({ title: 'Низкий приоритет', priority: 'low' });
    const critical = await svc().createTaskHuman({ title: 'Критичная', priority: 'critical' });
    const inbox = await svc().createTaskHuman({ title: 'В inbox', status: 'inbox' });

    const claimed = await svc().agentClaimTask({ id: low.id });
    expect(claimed.claimed).toBe(true);
    expect(claimed.task?.id).toBe(low.id);
    expect(claimed.task?.status).toBe('in_progress');
    expect(claimed.feedback).toEqual([]);

    const again = await svc().agentClaimTask({ id: low.id });
    expect(again.claimed).toBe(false);
    expect(again.reason).toBe('already_in_progress');
    expect(again.message).toContain('уже находится в работе');

    const other = await svc().agentClaimTask({ id: critical.id });
    expect(other.claimed).toBe(false);
    expect(other.reason).toBe('already_in_progress');
    expect(other.message).toContain(String(low.id));

    await svc().agentSubmitForReview({ id: low.id, summary: 'ok' });
    const inboxClaim = await svc().agentClaimTask({ id: inbox.id });
    expect(inboxClaim.claimed).toBe(false);
    expect(inboxClaim.reason).toBe('not_todo');
    expect(inboxClaim.message).toContain('todo');

    const reviewClaim = await svc().agentClaimTask({ id: low.id });
    expect(reviewClaim.claimed).toBe(false);
    expect(reviewClaim.reason).toBe('not_todo');

    const criticalClaim = await svc().agentClaimTask({ id: critical.id });
    expect(criticalClaim.claimed).toBe(true);
    expect(criticalClaim.task?.id).toBe(critical.id);
  });

  it('claim_task hides ai_allowed=false tasks with the same not-found error and returns feedback blocks', async () => {
    const hidden = await svc().createTaskHuman({ title: 'Скрытая', ai_allowed: false });
    const visible = await svc().createTaskHuman({ title: 'Видимая', criteria: ['a'] });
    const hiddenErr = await svc()
      .agentClaimTask({ id: hidden.id })
      .catch((e: unknown) => e);
    const missingErr = await svc()
      .agentClaimTask({ id: 99999 })
      .catch((e: unknown) => e);
    expect(hiddenErr).toBeInstanceOf(TrackerError);
    const normalize = (message: string): string => message.replace(/\d+/g, '<id>');
    expect(normalize((hiddenErr as TrackerError).message)).toBe(
      normalize((missingErr as TrackerError).message),
    );
    // failed attempts did not claim the visible task
    expect((await svc().agentGetTask({ id: visible.id })).status).toBe('todo');

    const first = await svc().agentClaimTask({ id: visible.id });
    expect(first.claimed).toBe(true);
    await svc().agentCheckCriterion({ id: visible.id, index: 1 });
    await svc().agentSubmitForReview({ id: visible.id, summary: 'Готово' });
    await svc().returnTaskHuman(visible.id, { comment: 'Поправь край' });
    const second = await svc().agentClaimTask({ id: visible.id });
    expect(second.claimed).toBe(true);
    expect(second.feedback?.some((e) => e.type === 'feedback' && e.text === 'Поправь край')).toBe(
      true,
    );
  });

  it('filters claim_next_task by tag', async () => {
    const a = await svc().createTaskHuman({
      title: 'UI задача',
      priority: 'critical',
      tags: ['ui'],
    });
    const b = await svc().createTaskHuman({ title: 'Арт задача', priority: 'low', tags: ['art'] });
    const claimed = await svc().agentClaimNext({ tag: 'art' });
    expect(claimed.claimed).toBe(true);
    expect(claimed.task?.id).toBe(b.id);
    await svc().agentSubmitForReview({ id: b.id, summary: 'ok' });
    const next = await svc().agentClaimNext({});
    expect(next.task?.id).toBe(a.id);
  });

  it('returns clear message when there is nothing to claim', async () => {
    const result = await svc().agentClaimNext({});
    expect(result.claimed).toBe(false);
    expect(result.reason).toBe('no_tasks');
    expect(result.message).toMatch(/Нет доступных задач/);
  });

  it('agent create_task always lands in inbox and refuses similar titles unless forced', async () => {
    const human = await svc().createTaskHuman({ title: 'Патрулирование врагов' });
    const refused = await svc().agentCreateTask({
      title: 'Патрулирование врага',
      priority: 'critical',
    });
    expect(refused.created).toBe(false);
    expect(refused.reason).toBe('similar_exists');
    expect((refused.similar as Array<{ id: number }>)[0].id).toBe(human.id);

    const forced = await svc().agentCreateTask({
      title: 'Патрулирование врага',
      priority: 'critical',
      tags: ['gameplay'],
      criteria: ['ходит', 'разворачивается'],
      force: true,
    });
    expect(forced.created).toBe(true);
    const task = forced.task as {
      status: string;
      created_by: string;
      ai_allowed: boolean;
      id: number;
    };
    expect(task.status).toBe('inbox');
    expect(task.created_by).toBe('agent');
    expect(task.ai_allowed).toBe(true);
    expect(task.id).toBe(human.id + 1);
  });

  it('enforces in_progress-only operations and allows add_note in todo/review', async () => {
    const task = await svc().createTaskHuman({
      title: 'Задача',
      criteria: ['первый', 'второй'],
    });
    // todo: add_note allowed, check_criterion/submit/block not
    const note = await svc().agentAddNote({
      id: task.id,
      text: 'смотрю',
      tools_used: ['godot-mcp'],
    });
    expect(note.ok).toBe(true);
    await expect(svc().agentCheckCriterion({ id: task.id, index: 1 })).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    await expect(svc().agentSubmitForReview({ id: task.id, summary: 'x' })).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    await expect(svc().agentBlockTask({ id: task.id, question: 'x' })).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });

    await svc().agentClaimNext({});
    const badIndex = await svc()
      .agentCheckCriterion({ id: task.id, index: 3 })
      .catch((e: unknown) => e);
    expect(badIndex).toMatchObject({ code: 'VALIDATION_ERROR' });
    const checked = await svc().agentCheckCriterion({ id: task.id, index: 2 });
    expect((checked.criteria as Array<{ checked: boolean }>)[1].checked).toBe(true);
    const unchecked = await svc().agentCheckCriterion({ id: task.id, index: 1, checked: false });
    expect((unchecked.criteria as Array<{ checked: boolean }>)[0].checked).toBe(false);

    const submitted = await svc().agentSubmitForReview({
      id: task.id,
      summary: 'Сделано',
      attachment_paths: [],
    });
    expect(submitted.status).toBe('review');
    expect(submitted.warnings).toEqual([expect.stringContaining('Не отмечены критерии')]);
    // review: add_note allowed, check_criterion not, submit not
    await expect(svc().agentAddNote({ id: task.id, text: 'дополнение' })).resolves.toMatchObject({
      ok: true,
    });
    await expect(svc().agentCheckCriterion({ id: task.id, index: 1 })).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    await expect(
      svc().agentSubmitForReview({ id: task.id, summary: 'ещё раз' }),
    ).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });

    // done: add_note not allowed
    await svc().acceptTaskHuman(task.id);
    await expect(svc().agentAddNote({ id: task.id, text: 'после' })).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
  });

  it('agent cannot mark tasks done or delete them (only human review actions do)', async () => {
    const task = await svc().createTaskHuman({ title: 'Задача' });
    await svc().agentClaimNext({});
    const submitted = await svc().agentSubmitForReview({ id: task.id, summary: 'Готово' });
    expect(submitted.status).toBe('review');
    // human accepts
    const accepted = await svc().acceptTaskHuman(task.id);
    expect(accepted.status).toBe('done');
    expect(accepted.journal.at(-1)).toMatchObject({ type: 'status', actor: 'human' });
    // accept only from review
    await expect(svc().acceptTaskHuman(task.id)).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
  });

  it('return from review with comment is highlighted on the next claim', async () => {
    const task = await svc().createTaskHuman({ title: 'Возврат', criteria: ['a'] });
    await svc().agentClaimNext({});
    await svc().agentCheckCriterion({ id: task.id, index: 1 });
    await svc().agentSubmitForReview({ id: task.id, summary: 'Первый заход' });
    const returned = await svc().returnTaskHuman(task.id, {
      comment: 'Поправь поворот врага',
    });
    expect(returned.status).toBe('todo');
    expect(returned.journal.at(-1)).toMatchObject({
      type: 'feedback',
      actor: 'human',
      text: 'Поправь поворот врага',
    });
    // cannot return from todo
    await expect(svc().returnTaskHuman(task.id, { comment: 'ещё' })).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    const claimed = await svc().agentClaimNext({});
    expect(claimed.claimed).toBe(true);
    expect(claimed.feedback).toHaveLength(1);
    expect(claimed.feedback?.[0].text).toBe('Поправь поворот врага');
    expect(claimed.task?.journal.some((j) => j.type === 'report')).toBe(true);
    expect(claimed.task?.journal.some((j) => j.type === 'feedback')).toBe(true);
  });

  it('blocked task answer is highlighted on next claim', async () => {
    const task = await svc().createTaskHuman({ title: 'Вопрос' });
    await svc().agentClaimNext({});
    const blocked = await svc().agentBlockTask({ id: task.id, question: 'Какой шрифт?' });
    expect(blocked.status).toBe('blocked');
    // agent can continue with another task while one is blocked
    const other = await svc().createTaskHuman({ title: 'Другая', priority: 'low' });
    const next = await svc().agentClaimNext({});
    expect(next.task?.id).toBe(other.id);
    await svc().agentSubmitForReview({ id: other.id, summary: 'ok' });

    // answer only from blocked
    const answered = await svc().answerTaskHuman(task.id, { answer: 'Используй Inter' });
    expect(answered.status).toBe('todo');
    expect(answered.journal.at(-1)).toMatchObject({ type: 'answer', text: 'Используй Inter' });

    const claimed = await svc().agentClaimNext({});
    expect(claimed.task?.id).toBe(task.id);
    expect(claimed.feedback?.some((e) => e.type === 'answer' && e.text === 'Используй Inter')).toBe(
      true,
    );
  });

  it('human free drag moves any task without cluttering the journal with status entries', async () => {
    const task = await svc().createTaskHuman({ title: 'Drag' });
    await svc().addJournalHuman(task.id, { type: 'comment', text: 'Смысловая запись' });
    const before = (await svc().getTaskHuman(task.id)).journal.length;
    const moved = await svc().moveTaskHuman(task.id, { status: 'review', order: 42 });
    expect(moved.status).toBe('review');
    expect(moved.order).toBe(42);
    expect(moved.journal).toHaveLength(before);
    expect(moved.journal.at(-1)).toMatchObject({ type: 'comment', text: 'Смысловая запись' });

    // a series of consecutive moves does not add entries either
    await svc().moveTaskHuman(task.id, { status: 'inbox' });
    const backToReview = await svc().moveTaskHuman(task.id, { status: 'review' });
    expect(backToReview.journal).toHaveLength(before);

    const done = await svc().moveTaskHuman(task.id, { status: 'done' });
    expect(done.status).toBe('done');
    expect(done.journal).toHaveLength(before);
    // human note after moves still goes to the journal
    const noted = await svc().addJournalHuman(task.id, { type: 'comment', text: 'После' });
    expect(noted.journal.at(-1)).toMatchObject({ type: 'comment', text: 'После' });
  });

  it('human journal accepts only comment/feedback/answer', async () => {
    const task = await svc().createTaskHuman({ title: 'Журнал' });
    const updated = await svc().addJournalHuman(task.id, { type: 'comment', text: 'Привет' });
    expect(updated.journal.at(-1)).toMatchObject({ type: 'comment', actor: 'human' });
    await expect(
      svc().addJournalHuman(task.id, { type: 'note', text: 'нельзя' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      svc().addJournalHuman(task.id, { type: 'comment', text: '   ' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('toggling ai_allowed on an in_progress task hides it from the agent and warns in UI', async () => {
    const task = await svc().createTaskHuman({ title: 'В работе' });
    await svc().agentClaimNext({});
    const updated = await svc().updateTaskHuman(task.id, { ai_allowed: false });
    expect(updated.status).toBe('in_progress');
    expect(updated.warnings.join(' ')).toContain('агент ещё мог начать работу');
    await expect(svc().agentGetTask({ id: task.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const list = await svc().agentListTasks({});
    expect(list.tasks).toHaveLength(0);
    const claim = await svc().agentClaimNext({});
    expect(claim.claimed).toBe(false);
    expect(claim.reason).toBe('no_tasks');

    // human still sees it
    const humanView = await svc().getTaskHuman(task.id);
    expect(humanView.ai_allowed).toBe(false);
    // bulk toggle back
    const bulk = await svc().bulkSetAiAllowedHuman({ ids: [task.id], ai_allowed: true });
    expect(bulk.updated).toEqual([task.id]);
    expect((await svc().agentGetTask({ id: task.id })).id).toBe(task.id);
  });

  it('bulk toggle updates flags and keeps filenames', async () => {
    const a = await svc().createTaskHuman({ title: 'A' });
    const b = await svc().createTaskHuman({ title: 'B' });
    const result = await svc().bulkSetAiAllowedHuman({
      ids: [a.id, b.id, 777],
      ai_allowed: false,
    });
    expect(result.updated.sort()).toEqual([a.id, b.id]);
    const all = await svc().getTaskHuman(a.id);
    expect(all.ai_allowed).toBe(false);
    expect(all.fileName).toBe(a.fileName);
  });

  it('moves files to items-private automatically when the mode is enabled', async () => {
    await ctx.cleanup();
    ctx = await createTestTracker({ itemsPrivateMode: true });
    const open = await svc().createTaskHuman({ title: 'Открытая', ai_allowed: true });
    const secret = await svc().createTaskHuman({ title: 'Закрытая', ai_allowed: false });
    let items = await fs.readdir(path.join(ctx.tasksDir, 'items'));
    let priv = await fs.readdir(path.join(ctx.tasksDir, 'items-private'));
    expect(items).toEqual([open.fileName]);
    expect(priv).toEqual([secret.fileName]);
    expect((await svc().getTaskHuman(secret.id)).folder).toBe('items-private');

    const moved = await svc().updateTaskHuman(open.id, { ai_allowed: false });
    expect(moved.folder).toBe('items-private');
    items = await fs.readdir(path.join(ctx.tasksDir, 'items'));
    priv = await fs.readdir(path.join(ctx.tasksDir, 'items-private'));
    expect(items).toEqual([]);
    expect(priv.sort()).toEqual([open.fileName, secret.fileName].sort());
    expect(moved.fileName).toBe(open.fileName);

    const back = await svc().updateTaskHuman(secret.id, { ai_allowed: true });
    expect(back.folder).toBe('items');
    priv = await fs.readdir(path.join(ctx.tasksDir, 'items-private'));
    expect(priv).toEqual([open.fileName]);
    // hidden tasks never visible to agent
    expect((await svc().agentListTasks({})).tasks.map((t) => t.id)).toEqual([secret.id]);
  });

  it('adds attachments from inside PROJECT_DIR and rejects escapes', async () => {
    const task = await svc().createTaskHuman({ title: 'Со скриншотом' });
    await svc().agentClaimNext({});
    const shot = path.join(ctx.projectDir, 'shot.png');
    await fs.writeFile(shot, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    const attached = await svc().agentAttach({ id: task.id, path: 'shot.png', caption: 'Сцена' });
    expect(attached.path).toBe(`attachments/${task.id}/shot.png`);
    const view = await svc().getTaskHuman(task.id);
    expect(view.attachments).toEqual([
      expect.objectContaining({ name: 'shot.png', kind: 'image', caption: 'Сцена' }),
    ]);

    // outside project
    const outside = path.join(ctx.dir, 'outside.png');
    await fs.writeFile(outside, Buffer.from([1, 2, 3]));
    await expect(svc().agentAttach({ id: task.id, path: '../outside.png' })).rejects.toMatchObject({
      code: 'ATTACH_OUTSIDE_PROJECT',
    });
    await expect(svc().agentAttach({ id: task.id, path: outside })).rejects.toMatchObject({
      code: 'ATTACH_OUTSIDE_PROJECT',
    });

    // files from tasks dir are refused
    const taskFile = path.join(ctx.tasksDir, 'items', task.fileName);
    const txtInTasks = path.join(ctx.tasksDir, 'note.txt');
    await fs.writeFile(txtInTasks, 'приватное');
    await expect(svc().agentAttach({ id: task.id, path: txtInTasks })).rejects.toMatchObject({
      code: 'ATTACH_OUTSIDE_PROJECT',
    });
    void taskFile;

    // disallowed type
    const exe = path.join(ctx.projectDir, 'evil.exe');
    await fs.writeFile(exe, Buffer.from([1, 2, 3]));
    await expect(svc().agentAttach({ id: task.id, path: 'evil.exe' })).rejects.toMatchObject({
      code: 'ATTACH_TYPE_NOT_ALLOWED',
    });

    // symlink pointing outside is rejected
    const link = path.join(ctx.projectDir, 'link.png');
    await fs.symlink(outside, link);
    await expect(svc().agentAttach({ id: task.id, path: 'link.png' })).rejects.toMatchObject({
      code: 'ATTACH_OUTSIDE_PROJECT',
    });

    // submit_for_review references the attachment
    const submitted = await svc().agentSubmitForReview({
      id: task.id,
      summary: 'Готово',
      attachment_paths: [`attachments/${task.id}/shot.png`],
    });
    expect(submitted.status).toBe('review');
    const view2 = await svc().getTaskHuman(task.id);
    expect(view2.journal.at(-1)?.attachments).toEqual([`attachments/${task.id}/shot.png`]);

    // referencing another task's attachment fails
    const other = await svc().createTaskHuman({ title: 'Другая' });
    await svc().agentClaimNext({});
    await expect(
      svc().agentSubmitForReview({
        id: other.id,
        summary: 'x',
        attachment_paths: [`attachments/${task.id}/shot.png`],
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('deletes a task with its attachments and logs human deletion', async () => {
    const task = await svc().createTaskHuman({ title: 'Удалить' });
    const file = path.join(ctx.projectDir, 'shot.png');
    await fs.writeFile(file, Buffer.from([1]));
    await svc().agentAttach({ id: task.id, path: 'shot.png' });
    const deleted = await svc().deleteTaskHuman(task.id);
    expect(deleted.deleted).toBe(true);
    await expect(svc().getTaskHuman(task.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(svc().agentGetTask({ id: task.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const attachmentsDir = path.join(ctx.tasksDir, 'attachments', String(task.id));
    await expect(fs.access(attachmentsDir)).rejects.toThrow();
  });

  it('returns validation errors for invalid input', async () => {
    await expect(svc().createTaskHuman({ title: '   ' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(svc().createTaskHuman({ title: 'x', unknown: 1 })).resolves.toBeDefined();
    await expect(svc().moveTaskHuman(1, { status: 'nope' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(svc().updateTaskHuman(1, { priority: 'urgent' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('cleanupLegacyJournalHuman removes legacy manual status entries and keeps meaningful ones', async () => {
    const task = await svc().createTaskHuman({ title: 'Legacy', description: 'x' });
    await svc().agentClaimNext({});
    await svc().agentSubmitForReview({ id: task.id, summary: 'Готово' });
    await svc().acceptTaskHuman(task.id);
    await svc().addJournalHuman(task.id, { type: 'comment', text: 'Комментарий' });
    await ctx.tracker.store.runExclusive(async () => {
      await ctx.tracker.store.updateUnlocked(task.id, (current) => {
        const next = {
          frontmatter: {
            ...current.frontmatter,
            tags: [...current.frontmatter.tags],
            godot_refs: [...current.frontmatter.godot_refs],
          },
          description: current.description,
          criteria: current.criteria.map((c) => ({ ...c })),
          journal: current.journal.map((j) => ({
            ...j,
            tools_used: [...j.tools_used],
            attachments: [...j.attachments],
          })),
        };
        next.journal.unshift(
          {
            time: '2026-12-19T10:00:00.000Z',
            actor: 'human',
            type: 'status',
            text: 'todo → inbox',
            tools_used: [],
            attachments: [],
          },
          {
            time: '2026-12-19T10:01:00.000Z',
            actor: 'human',
            type: 'status',
            text: 'inbox → todo',
            tools_used: [],
            attachments: [],
          },
        );
        return next;
      });
    });
    const seeded = await svc().getTaskHuman(task.id);
    const seededUpdatedAt = seeded.updated_at;
    expect(seeded.journal.filter((e) => e.type === 'status')).toHaveLength(4);

    const result = await svc().cleanupLegacyJournalHuman();
    expect(result).toEqual({ removed: 2, tasksChanged: 1 });
    const cleaned = await svc().getTaskHuman(task.id);
    expect(cleaned.updated_at).toBe(seededUpdatedAt);
    expect(cleaned.journal.map((e) => `${e.actor}:${e.type}:${e.text}`)).toEqual([
      'agent:status:todo → in_progress',
      'agent:report:Готово',
      'human:status:review → done',
      'human:comment:Комментарий',
    ]);
    expect(await svc().cleanupLegacyJournalHuman()).toEqual({ removed: 0, tasksChanged: 0 });
  });

  it('claim responses include a block_task reminder and flag needs-decision tasks', async () => {
    const normal = await svc().createTaskHuman({ title: 'Обычная' });
    const first = await svc().agentClaimTask({ id: normal.id });
    expect(first.claimed).toBe(true);
    expect(first.reminder).toContain('block_task');
    expect(first.reminder).toContain('in_progress');
    expect(first.reminder).not.toContain('Задача помечена needs-decision');
    await svc().agentSubmitForReview({ id: normal.id, summary: 'ok' });

    const decision = await svc().createTaskHuman({
      title: 'Нужно решение',
      tags: ['needs-decision'],
    });
    const second = await svc().agentClaimNext({});
    expect(second.claimed).toBe(true);
    expect(second.task?.id).toBe(decision.id);
    expect(second.reminder).toContain('Задача помечена needs-decision');
    expect(second.reminder).toContain('block_task');
  });

  it('human can delete only own comment/feedback/answer journal entries', async () => {
    const task = await svc().createTaskHuman({ title: 'Возврат с комментарием' });
    await svc().agentClaimNext({});
    await svc().agentSubmitForReview({ id: task.id, summary: 'Отчёт' });
    const returned = await svc().returnTaskHuman(task.id, { comment: 'Поправь край' });
    const feedbackIndex = returned.journal.findIndex((e) => e.type === 'feedback') + 1;
    expect(feedbackIndex).toBeGreaterThan(0);

    // agent entries and status entries cannot be deleted by a human
    await expect(svc().deleteJournalHuman(task.id, 1)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(svc().deleteJournalHuman(task.id, 99)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(svc().deleteJournalHuman(task.id, 0)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });

    const deleted = await svc().deleteJournalHuman(task.id, feedbackIndex);
    expect(deleted.journal.some((e) => e.type === 'feedback')).toBe(false);
    expect(deleted.journal.some((e) => e.type === 'report')).toBe(true);
    expect(deleted.journal.some((e) => e.type === 'status' && e.actor === 'agent')).toBe(true);

    // next claim no longer highlights the deleted feedback
    const claimed = await svc().agentClaimNext({});
    expect(claimed.claimed).toBe(true);
    expect(claimed.feedback).toEqual([]);
    expect(claimed.reminder).not.toContain('возвращена на доработку');
  });

  it('agent can add criteria in_progress, idempotently, and is reminded when a task was returned', async () => {
    const task = await svc().createTaskHuman({
      title: 'Доработка',
      criteria: ['Первый критерий'],
    });
    await svc().agentClaimNext({});
    await svc().agentSubmitForReview({ id: task.id, summary: 'Готово' });
    await svc().returnTaskHuman(task.id, { comment: 'Добавь проверку края' });
    const claimed = await svc().agentClaimNext({});
    expect(claimed.claimed).toBe(true);
    expect(claimed.reminder).toContain('add_criterion');
    expect(claimed.reminder).toContain('feedback');

    const added = await svc().agentAddCriterion({ id: task.id, text: 'Проверка края' });
    expect(added).toMatchObject({ ok: true, added: true, index: 2 });
    expect(added.criteria).toEqual([
      { text: 'Первый критерий', checked: false },
      { text: 'Проверка края', checked: false },
    ]);
    const duplicate = await svc().agentAddCriterion({ id: task.id, text: '  Проверка края  ' });
    expect(duplicate).toMatchObject({ ok: true, added: false, index: 2 });
    expect(duplicate.criteria).toHaveLength(2);

    const todo = await svc().createTaskHuman({ title: 'В Todo' });
    await expect(svc().agentAddCriterion({ id: todo.id, text: 'Нельзя' })).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    const hidden = await svc().createTaskHuman({ title: 'Скрытая', ai_allowed: false });
    await expect(svc().agentAddCriterion({ id: hidden.id, text: 'x' })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
