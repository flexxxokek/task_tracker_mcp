import { describe, expect, it } from 'vitest';
import {
  buildToolsBlock,
  computeResolvedHints,
  normalizeToolHints,
  compactToolHints,
  type ToolsConfig,
  type ToolsSnapshot,
} from '../src/index.js';

const config: ToolsConfig = {
  tools: {
    'godot-mcp': { mode: 'recommend', note: 'Запуск сцен и скриншоты' },
    sculta: { mode: 'avoid', note: 'Только для 3D-ассетов, не для UI' },
    'gdscript-style': { mode: 'neutral', note: '' },
  },
  tag_rules: {
    ui: ['godot-mcp', 'gdscript-style'],
    art: ['sculta'],
    mixed: { sculta: 'recommend', 'godot-mcp': 'avoid' },
  },
};

function snapshot(items: ToolsSnapshot['items']): ToolsSnapshot {
  return {
    schema_version: 1,
    generated_at: '2026-12-18T09:05:00.000Z',
    generated_by: 'deepseek-harness',
    items,
  };
}

describe('tool hint layers', () => {
  it('uses project modes as the base layer', () => {
    const hints = computeResolvedHints(config, { tags: [], tool_hints: {} });
    const byName = Object.fromEntries(hints.map((h) => [h.name, h]));
    expect(byName['godot-mcp']).toMatchObject({ mode: 'recommend', source: 'project' });
    expect(byName.sculta).toMatchObject({ mode: 'avoid', source: 'project' });
    expect(byName['gdscript-style']).toMatchObject({ mode: 'neutral', source: 'project' });
  });

  it('tag rules connect tools as recommend and override project layer', () => {
    const hints = computeResolvedHints(config, { tags: ['art'], tool_hints: {} });
    const sculta = hints.find((h) => h.name === 'sculta');
    expect(sculta?.mode).toBe('recommend');
    expect(sculta?.source).toBe('tag');
    // project note is kept
    expect(sculta?.note).toBe('Только для 3D-ассетов, не для UI');
  });

  it('resolves conflicting tag modes with avoid > recommend > neutral', () => {
    const hints = computeResolvedHints(config, { tags: ['art', 'mixed'], tool_hints: {} });
    const byName = Object.fromEntries(hints.map((h) => [h.name, h]));
    // art: sculta=recommend, mixed: sculta=recommend, godot-mcp=avoid
    expect(byName.sculta.mode).toBe('recommend');
    expect(byName['godot-mcp'].mode).toBe('avoid');
    const more = computeResolvedHints(
      {
        ...config,
        tag_rules: {
          a: { x: 'recommend' },
          b: { x: 'avoid' },
          c: { x: 'neutral' },
        },
      },
      { tags: ['a', 'c', 'b'], tool_hints: {} },
    );
    expect(more.find((h) => h.name === 'x')?.mode).toBe('avoid');
  });

  it('card layer overrides tag and project layers and carries required flag', () => {
    const hints = computeResolvedHints(config, {
      tags: ['ui'],
      tool_hints: {
        'godot-mcp': { mode: 'recommend', required: true },
        sculta: 'recommend',
      },
    });
    const byName = Object.fromEntries(hints.map((h) => [h.name, h]));
    expect(byName['godot-mcp']).toMatchObject({
      mode: 'recommend',
      required: true,
      source: 'card',
    });
    expect(byName.sculta).toMatchObject({ mode: 'recommend', source: 'card' });
    expect(byName['gdscript-style']).toMatchObject({ mode: 'recommend', source: 'tag' });
  });

  it('normalizes and compacts hint entries', () => {
    const normalized = normalizeToolHints({
      a: 'avoid',
      b: { mode: 'recommend', required: true },
      c: { mode: 'neutral' },
    });
    expect(normalized).toEqual({
      a: { mode: 'avoid', required: false },
      b: { mode: 'recommend', required: true },
      c: { mode: 'neutral', required: false },
    });
    expect(compactToolHints(normalized)).toEqual({
      a: 'avoid',
      b: { mode: 'recommend', required: true },
      c: 'neutral',
    });
  });
});

describe('buildToolsBlock', () => {
  const task = {
    tags: [] as string[],
    tool_hints: { 'godot-mcp': { mode: 'recommend' as const, required: true } },
    tool_hint_note: 'Проверь результат скриншотом сцены.',
  };
  const baseCtx = {
    snapshot: snapshot([
      { name: 'godot-mcp', type: 'mcp' as const, description: '', status: 'available' as const },
      { name: 'sculta', type: 'mcp' as const, description: '', status: 'available' as const },
    ]),
    snapshotErrors: [] as string[],
    snapshotPresent: true,
    stale: false,
    ageHours: 1,
    maxAgeHours: 30,
    snapshotPath: 'tasks/tools-snapshot.json',
  };

  it('lists recommended/avoid tools and marks required ones', () => {
    const block = buildToolsBlock(baseCtx, config, task);
    expect(block.recommended).toEqual([
      { name: 'godot-mcp', note: 'Запуск сцен и скриншоты', required: true },
    ]);
    expect(block.avoid.map((a) => a.name)).toEqual(['sculta']);
    expect(block.warnings).toEqual([]);
    expect(block.text).toContain('godot-mcp **(обязательно)**');
    expect(block.text).toContain('Заметка к задаче: Проверь результат скриншотом сцены.');
    expect(block.text).toContain('### Избегать');
  });

  it('warns about a recommended tool missing from the snapshot', () => {
    const block = buildToolsBlock(
      {
        ...baseCtx,
        snapshot: snapshot([{ name: 'sculta', type: 'mcp', description: '', status: 'available' }]),
      },
      config,
      task,
    );
    expect(block.warnings.join('\n')).toContain('отсутствует в снимке');
  });

  it('warns about unavailable recommended tools', () => {
    const block = buildToolsBlock(
      {
        ...baseCtx,
        snapshot: snapshot([
          { name: 'godot-mcp', type: 'mcp', description: '', status: 'unavailable' },
          { name: 'sculta', type: 'mcp', description: '', status: 'available' },
        ]),
      },
      config,
      task,
    );
    expect(block.warnings.join('\n')).toContain('unavailable');
  });

  it('warns when the snapshot is stale', () => {
    const block = buildToolsBlock({ ...baseCtx, stale: true, ageHours: 40 }, config, task);
    expect(block.warnings.join('\n')).toContain('устарел');
    expect(block.warnings.join('\n')).toContain('40.0 ч');
  });

  it('warns when there is no snapshot', () => {
    const block = buildToolsBlock(
      { ...baseCtx, snapshot: null, snapshotPresent: false, ageHours: null },
      config,
      task,
    );
    expect(block.warnings.join('\n')).toContain('Снимок инструментов отсутствует');
  });

  it('warns about invalid snapshot and says the previous valid version is used', () => {
    const block = buildToolsBlock(
      { ...baseCtx, snapshotErrors: ['items.0.name: Required'] },
      config,
      task,
    );
    expect(block.warnings.join('\n')).toContain('невалиден');
    expect(block.warnings.join('\n')).toContain('предыдущая валидная версия');
  });
});
