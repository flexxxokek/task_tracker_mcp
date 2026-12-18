import { describe, expect, it } from 'vitest';
import { parseTaskFile, serializeTaskFile, TaskFileParseError } from '../src/core/frontmatter.js';
import { taskFileName, slugifyTitle } from '../src/core/slug.js';

const SAMPLE = `---
id: 42
title: Патрулирование врагов
status: todo
priority: high
tags: [gameplay]
ai_allowed: true
created_by: human
created_at: 2026-12-18T10:00:00Z
updated_at: 2026-12-18T10:00:00Z
order: 1000
godot_refs: [res://enemies/patrol.gd]
tool_hints:
  godot-mcp: recommend
  sculta: avoid
tool_hint_note: Проверь результат скриншотом сцены.
recurring_key: null
---

## Описание
Свободный markdown.

## Критерии готовности
- [ ] Враг ходит между двумя точками
- [x] Разворачивается у края платформы

## Журнал
### 2026-12-18T14:03:00Z · agent · note
Текст записи.
`;

describe('parseTaskFile', () => {
  it('parses the canonical example', () => {
    const parsed = parseTaskFile(SAMPLE);
    expect(parsed.frontmatter.id).toBe(42);
    expect(parsed.frontmatter.title).toBe('Патрулирование врагов');
    expect(parsed.frontmatter.status).toBe('todo');
    expect(parsed.frontmatter.priority).toBe('high');
    expect(parsed.frontmatter.tags).toEqual(['gameplay']);
    expect(parsed.frontmatter.ai_allowed).toBe(true);
    expect(parsed.frontmatter.created_by).toBe('human');
    expect(parsed.frontmatter.created_at).toBe('2026-12-18T10:00:00.000Z');
    expect(parsed.frontmatter.godot_refs).toEqual(['res://enemies/patrol.gd']);
    expect(parsed.frontmatter.tool_hints).toEqual({ 'godot-mcp': 'recommend', sculta: 'avoid' });
    expect(parsed.frontmatter.recurring_key).toBeNull();
    expect(parsed.description).toBe('Свободный markdown.');
    expect(parsed.criteria).toEqual([
      { text: 'Враг ходит между двумя точками', checked: false },
      { text: 'Разворачивается у края платформы', checked: true },
    ]);
    expect(parsed.journal).toHaveLength(1);
    expect(parsed.journal[0]).toMatchObject({
      actor: 'agent',
      type: 'note',
      text: 'Текст записи.',
      tools_used: [],
      attachments: [],
    });
  });

  it('applies defaults for optional frontmatter fields', () => {
    const raw = `---
id: 1
title: Минимальная задача
status: inbox
created_by: agent
created_at: 2026-12-18T10:00:00Z
updated_at: 2026-12-18T10:00:00Z
---
`;
    const parsed = parseTaskFile(raw);
    expect(parsed.frontmatter.priority).toBe('normal');
    expect(parsed.frontmatter.tags).toEqual([]);
    expect(parsed.frontmatter.ai_allowed).toBe(true);
    expect(parsed.frontmatter.order).toBe(0);
    expect(parsed.frontmatter.tool_hints).toEqual({});
    expect(parsed.description).toBe('');
    expect(parsed.criteria).toEqual([]);
    expect(parsed.journal).toEqual([]);
  });

  it('handles CRLF line endings and BOM', () => {
    const crlf = `\uFEFF${SAMPLE.replace(/\n/g, '\r\n')}`;
    const parsed = parseTaskFile(crlf);
    expect(parsed.frontmatter.id).toBe(42);
    expect(parsed.description).toBe('Свободный markdown.');
    expect(parsed.criteria).toHaveLength(2);
    expect(parsed.journal).toHaveLength(1);
  });

  it('parses journal meta (tools_used, attachments) and markdown subheadings in text', () => {
    const raw = `---
id: 7
title: Отчёт
status: review
created_by: agent
created_at: 2026-12-18T10:00:00Z
updated_at: 2026-12-18T10:00:00Z
---

## Описание

## Критерии готовности

## Журнал
### 2026-12-18T11:00:00Z · agent · report
<!-- meta: {"tools_used":["godot-mcp","sculta"],"attachments":["attachments/7/shot.png"]} -->
Сделано.

### Подзаголовок внутри текста
- [x] не критерий

### 2026-12-18T12:00:00Z · human · feedback
Верни на доработку.
`;
    const parsed = parseTaskFile(raw);
    expect(parsed.journal).toHaveLength(2);
    expect(parsed.journal[0].tools_used).toEqual(['godot-mcp', 'sculta']);
    expect(parsed.journal[0].attachments).toEqual(['attachments/7/shot.png']);
    expect(parsed.journal[0].text).toContain('### Подзаголовок внутри текста');
    expect(parsed.journal[1].type).toBe('feedback');
    expect(parsed.journal[1].actor).toBe('human');
  });

  it('rejects files without frontmatter or with invalid fields', () => {
    expect(() => parseTaskFile('просто текст')).toThrow(TaskFileParseError);
    expect(() =>
      parseTaskFile(`---
id: 1
title: ""
status: todo
created_by: human
created_at: 2026-12-18T10:00:00Z
updated_at: 2026-12-18T10:00:00Z
---
`),
    ).toThrow(/заголовок|title/i);
    expect(() =>
      parseTaskFile(`---
id: 1
title: x
status: unknown
created_by: human
created_at: 2026-12-18T10:00:00Z
updated_at: 2026-12-18T10:00:00Z
---
`),
    ).toThrow(/status/);
    expect(() =>
      parseTaskFile(`---
id: 1
title: [broken
---
`),
    ).toThrow(TaskFileParseError);
  });

  it('rejects malformed journal headers and criteria lines', () => {
    const base = `---
id: 1
title: x
status: todo
created_by: human
created_at: 2026-12-18T10:00:00Z
updated_at: 2026-12-18T10:00:00Z
---
`;
    expect(() =>
      parseTaskFile(`${base}\n## Журнал\n### 2026-12-18T10:00:00Z · agent · wrongtype\nтекст\n`),
    ).toThrow(/формат/);
    expect(() =>
      parseTaskFile(`${base}\n## Журнал\n### 2026-12-18T10:00:00Z · robot · note\nтекст\n`),
    ).toThrow(TaskFileParseError);
    expect(() =>
      parseTaskFile(`${base}\n## Критерии готовности\nпросто строка без чекбокса\n`),
    ).toThrow(/Критерии/);
  });

  it('preserves unknown markdown headings inside the description', () => {
    const raw = `---
id: 1
title: x
status: todo
created_by: human
created_at: 2026-12-18T10:00:00Z
updated_at: 2026-12-18T10:00:00Z
---

## Описание
Текст.

## Детали реализации
Подробности.

## Критерии готовности
- [ ] готово
`;
    const parsed = parseTaskFile(raw);
    expect(parsed.description).toContain('## Детали реализации');
    expect(parsed.description).toContain('Подробности.');
    expect(parsed.criteria).toHaveLength(1);
  });
});

describe('serializeTaskFile', () => {
  it('roundtrips a parsed task without losing data', () => {
    const first = parseTaskFile(SAMPLE);
    const text = serializeTaskFile(first.frontmatter, first);
    expect(text.startsWith('---\n')).toBe(true);
    expect(text).toContain('## Описание');
    expect(text).toContain('- [x] Разворачивается у края платформы');
    expect(text).toContain('### 2026-12-18T14:03:00Z · agent · note');
    const second = parseTaskFile(text);
    expect(second).toEqual(first);
    // stable serialization
    expect(serializeTaskFile(second.frontmatter, second)).toBe(text);
  });

  it('serializes object tool hints with required flag and reads them back', () => {
    const parsed = parseTaskFile(SAMPLE);
    const fm = {
      ...parsed.frontmatter,
      tool_hints: {
        'godot-mcp': { mode: 'recommend' as const, required: true },
        sculta: 'avoid' as const,
      },
    };
    const text = serializeTaskFile(fm, parsed);
    const again = parseTaskFile(text);
    expect(again.frontmatter.tool_hints).toEqual({
      'godot-mcp': { mode: 'recommend', required: true },
      sculta: 'avoid',
    });
  });

  it('writes journal meta for tools and attachments', () => {
    const parsed = parseTaskFile(SAMPLE);
    const text = serializeTaskFile(parsed.frontmatter, {
      ...parsed,
      journal: [
        {
          time: '2026-12-18T14:03:00Z',
          actor: 'agent',
          type: 'report',
          text: 'Готово',
          tools_used: ['godot-mcp'],
          attachments: ['attachments/42/a.png'],
        },
      ],
    });
    expect(text).toContain(
      '<!-- meta: {"tools_used":["godot-mcp"],"attachments":["attachments/42/a.png"]} -->',
    );
    const again = parseTaskFile(text);
    expect(again.journal[0].tools_used).toEqual(['godot-mcp']);
    expect(again.journal[0].attachments).toEqual(['attachments/42/a.png']);
  });
});

describe('slug', () => {
  it('transliterates Russian titles', () => {
    expect(slugifyTitle('Патрулирование врагов')).toBe('patrulirovanie-vragov');
    expect(slugifyTitle('  Ёжик и 100% UI!  ')).toBe('ezhik-i-100-ui');
    expect(slugifyTitle('???')).toBe('task');
    expect(taskFileName(42, 'Патрулирование врагов')).toBe('042-patrulirovanie-vragov.md');
    expect(taskFileName(7, 'A')).toBe('007-a.md');
  });
});
