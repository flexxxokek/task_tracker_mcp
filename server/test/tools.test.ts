import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createTestTracker, waitFor, type TestTracker } from './helpers.js';

const NOW = new Date('2026-12-18T12:00:00.000Z');

function snapshotJson(
  generatedAt: string,
  items: Array<Record<string, unknown>> = [
    { name: 'godot-mcp', type: 'mcp', description: 'Сцены', status: 'available', tools: ['run'] },
    { name: 'sculta', type: 'mcp', description: '3D', status: 'available' },
    { name: 'gdscript-style', type: 'skill', description: 'Стиль' },
  ],
): string {
  return JSON.stringify(
    {
      schema_version: 1,
      generated_at: generatedAt,
      generated_by: 'deepseek-harness',
      items,
    },
    null,
    2,
  );
}

describe('tools registry', () => {
  let ctx: TestTracker;
  let current: Date;

  async function setup(): Promise<void> {
    current = new Date(NOW);
    ctx = await createTestTracker({}, { now: () => current });
  }
  afterEach(async () => {
    await ctx.cleanup();
  });
  const svc = () => ctx.tracker.service;
  const snapshotPath = () => path.join(ctx.tasksDir, 'tools-snapshot.json');
  const configPath = () => path.join(ctx.tasksDir, 'tools-config.yaml');

  it('warns in claim_next_task when there is no snapshot', async () => {
    await setup();
    await svc().createTaskHuman({
      title: 'Задача',
      tags: ['ui'],
      tool_hints: { 'godot-mcp': 'recommend' },
    });
    const claim = await svc().agentClaimNext({});
    expect(claim.claimed).toBe(true);
    expect(claim.tools?.warnings.join('\n')).toContain('Снимок инструментов отсутствует');
    expect(claim.tools?.recommended.map((r) => r.name)).toEqual(['godot-mcp']);
    const valid = await svc().agentValidateSnapshot();
    expect(valid.valid).toBe(false);
    expect(valid.errors.join(' ')).toContain('не найден');
  });

  it('validates a snapshot and keeps the last valid one when the file becomes invalid', async () => {
    await setup();
    await fs.writeFile(snapshotPath(), snapshotJson(NOW.toISOString()));
    const valid = await svc().agentValidateSnapshot();
    expect(valid.valid).toBe(true);
    expect(valid.errors).toEqual([]);
    let overview = await svc().getToolsOverviewHuman();
    expect(overview.snapshot?.items.map((i) => i.name)).toEqual([
      'godot-mcp',
      'sculta',
      'gdscript-style',
    ]);
    expect(overview.snapshot_errors).toEqual([]);
    expect(overview.snapshot_stale).toBe(false);
    expect(overview.snapshot_present).toBe(true);

    // write an invalid file
    await fs.writeFile(snapshotPath(), '{"schema_version": 1, "items": []}');
    const invalid = await svc().agentValidateSnapshot();
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.length).toBeGreaterThan(0);
    overview = await svc().getToolsOverviewHuman();
    expect(overview.snapshot_errors.length).toBeGreaterThan(0);
    expect(overview.snapshot?.items).toHaveLength(3); // previous valid kept
    expect(overview.snapshot_present).toBe(true);

    // claim block reports invalid snapshot and uses previous valid snapshot
    const task = await svc().createTaskHuman({
      title: 'С рекомендацией',
      tool_hints: { 'godot-mcp': 'recommend' },
    });
    const claim = await svc().agentClaimNext({});
    expect(claim.task?.id).toBe(task.id);
    expect(claim.tools?.warnings.join('\n')).toContain('невалиден');
    expect(claim.tools?.warnings.join('\n')).toContain('предыдущая валидная версия');
    expect(claim.tools?.recommended.map((r) => r.name)).toEqual(['godot-mcp']);

    // fix the file
    await fs.writeFile(snapshotPath(), snapshotJson(NOW.toISOString()));
    overview = await svc().getToolsOverviewHuman();
    expect(overview.snapshot_errors).toEqual([]);

    // delete the file → no snapshot, no errors
    await fs.unlink(snapshotPath());
    overview = await svc().getToolsOverviewHuman();
    expect(overview.snapshot).toBeNull();
    expect(overview.snapshot_present).toBe(false);
    await expect(svc().agentValidateSnapshot()).resolves.toMatchObject({ valid: false });
  });

  it('watches the snapshot file and reports validation errors live', async () => {
    await setup();
    await fs.writeFile(snapshotPath(), snapshotJson(NOW.toISOString()));
    await waitFor(async () => {
      const o = await ctx.tracker.toolsRegistry.getOverview();
      return o.snapshot !== null && o.snapshot_errors.length === 0;
    });
    await fs.writeFile(snapshotPath(), 'not json');
    await waitFor(async () => {
      const o = ctx.tracker.toolsRegistry.getOverview();
      return o.snapshot_errors.length > 0;
    });
    const o = ctx.tracker.toolsRegistry.getOverview();
    expect(o.snapshot).not.toBeNull();
  });

  it('rejects schema violations', async () => {
    await setup();
    const cases: string[] = [
      JSON.stringify({
        schema_version: 2,
        generated_at: NOW.toISOString(),
        generated_by: 'x',
        items: [],
      }),
      JSON.stringify({
        schema_version: 1,
        generated_at: NOW.toISOString(),
        generated_by: 'x',
        items: [{ name: 'a', type: 'skill', description: '', tools: ['x'] }],
      }),
      JSON.stringify({
        schema_version: 1,
        generated_at: NOW.toISOString(),
        generated_by: 'x',
        items: [
          { name: 'a', type: 'mcp' },
          { name: 'a', type: 'skill' },
        ],
      }),
      JSON.stringify({
        schema_version: 1,
        generated_at: 'not-a-date',
        generated_by: 'x',
        items: [],
      }),
      JSON.stringify({
        schema_version: 1,
        generated_at: NOW.toISOString(),
        generated_by: 'x',
        items: [],
        extra: true,
      }),
      '{ broken',
    ];
    for (const content of cases) {
      await fs.writeFile(snapshotPath(), content);
      const result = await svc().agentValidateSnapshot();
      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    }
  });

  it('warns when the snapshot is stale', async () => {
    await setup();
    const oldTime = new Date(NOW.getTime() - 40 * 3_600_000).toISOString();
    await fs.writeFile(snapshotPath(), snapshotJson(oldTime));
    const overview = await svc().getToolsOverviewHuman();
    expect(overview.snapshot_stale).toBe(true);
    expect(overview.snapshot_age_hours).toBeCloseTo(40, 1);
    const task = await svc().createTaskHuman({
      title: 'Старая',
      tool_hints: { 'godot-mcp': 'recommend' },
    });
    const claim = await svc().agentClaimNext({});
    expect(claim.task?.id).toBe(task.id);
    expect(claim.tools?.warnings.join('\n')).toContain('устарел');

    // fresh snapshot clears the warning
    await fs.writeFile(snapshotPath(), snapshotJson(NOW.toISOString()));
    const fresh = await svc().getToolsOverviewHuman();
    expect(fresh.snapshot_stale).toBe(false);
  });

  it('warns when a recommended tool is missing or unavailable in the snapshot', async () => {
    await setup();
    await fs.writeFile(
      snapshotPath(),
      snapshotJson(NOW.toISOString(), [
        { name: 'godot-mcp', type: 'mcp', description: '', status: 'unavailable' },
      ]),
    );
    const task = await svc().createTaskHuman({
      title: 'Нужны инструменты',
      tool_hints: { 'godot-mcp': 'recommend', 'missing-tool': 'recommend' },
    });
    const claim = await svc().agentClaimNext({});
    expect(claim.task?.id).toBe(task.id);
    const warnings = claim.tools?.warnings.join('\n') ?? '';
    expect(warnings).toContain('unavailable');
    expect(warnings).toContain('missing-tool');
    expect(warnings).toContain('block_task');
  });

  it('saves tools-config.yaml from the UI and keeps it across snapshot rewrites', async () => {
    await setup();
    const config = {
      tools: {
        'godot-mcp': { mode: 'recommend', note: 'Обязателен для проверки' },
        sculta: { mode: 'avoid', note: 'Только для 3D' },
      },
      tag_rules: {
        art: ['sculta'],
        ui: ['godot-mcp', 'gdscript-style'],
      },
    };
    const saved = await svc().setToolsConfigHuman(config);
    expect(saved.tools['godot-mcp'].mode).toBe('recommend');
    const yaml = await fs.readFile(configPath(), 'utf8');
    expect(yaml).toContain('godot-mcp:');
    expect(yaml).toContain('tag_rules:');
    await expect(
      svc().setToolsConfigHuman({ tools: { x: { mode: 'invalid' } } }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    const overview = await svc().getToolsOverviewHuman();
    expect(overview.config.tools.sculta.mode).toBe('avoid');

    // write snapshot, then rewrite it: config must survive
    await fs.writeFile(snapshotPath(), snapshotJson(NOW.toISOString()));
    await fs.writeFile(
      snapshotPath(),
      snapshotJson(NOW.toISOString(), [
        { name: 'godot-mcp', type: 'mcp', description: '', status: 'available' },
      ]),
    );
    const overview2 = await svc().getToolsOverviewHuman();
    expect(overview2.config).toEqual(saved);
    expect(overview2.snapshot_errors).toEqual([]);
  });

  it('applies three hint layers in claim_next_task', async () => {
    await setup();
    await fs.writeFile(
      snapshotPath(),
      snapshotJson(NOW.toISOString(), [
        { name: 'godot-mcp', type: 'mcp', description: '', status: 'available' },
        { name: 'sculta', type: 'mcp', description: '', status: 'available' },
        { name: 'gdscript-style', type: 'skill', description: '', status: 'available' },
      ]),
    );
    await svc().setToolsConfigHuman({
      tools: {
        'godot-mcp': { mode: 'neutral', note: 'Базово нейтрально' },
        sculta: { mode: 'avoid', note: 'Не для UI' },
        'gdscript-style': { mode: 'neutral', note: '' },
      },
      tag_rules: { ui: ['godot-mcp', 'gdscript-style'] },
    });
    await svc().createTaskHuman({
      title: 'Слои',
      tags: ['ui'],
      tool_hints: { 'godot-mcp': { mode: 'recommend', required: true }, 'custom-tool': 'avoid' },
      tool_hint_note: 'Проверь скриншотом.',
    });
    const claim = await svc().agentClaimNext({});
    expect(claim.tools?.recommended).toEqual([
      { name: 'gdscript-style', note: '', required: false },
      { name: 'godot-mcp', note: 'Базово нейтрально', required: true },
    ]);
    expect(claim.tools?.avoid.map((a) => a.name)).toEqual(['custom-tool', 'sculta']);
    expect(claim.tools?.avoid[0].note).toContain('избегаемый');
    expect(claim.tools?.avoid[1].note).toBe('Не для UI');
    expect(claim.tools?.text).toContain('**(обязательно)**');
    expect(claim.tools?.text).toContain('Проверь скриншотом.');
    // custom-tool is recommended? no, it's avoid, so absence from snapshot is not a warning
    expect(claim.tools?.warnings.join('\n')).not.toContain('custom-tool');
  });

  it('get_tools_overview returns snapshot, config and age', async () => {
    await setup();
    await fs.writeFile(snapshotPath(), snapshotJson(NOW.toISOString()));
    await svc().setToolsConfigHuman({ tools: { sculta: { mode: 'neutral', note: 'ok' } } });
    const overview = await svc().agentGetToolsOverview();
    expect(overview.snapshot?.schema_version).toBe(1);
    expect(overview.snapshot?.items).toHaveLength(3);
    expect(overview.config.tools.sculta.note).toBe('ok');
    expect(overview.snapshot_age_hours).toBeCloseTo(0, 3);
    expect(overview.max_age_hours).toBe(30);
    expect(overview.snapshot_path).toBe('tasks/tools-snapshot.json');
  });
});
