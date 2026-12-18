import matter from 'gray-matter';
import {
  taskFrontmatterSchema,
  journalEntrySchema,
  type Criterion,
  type JournalEntry,
  type TaskFrontmatter,
} from '@task-tracker/shared';
import type { ZodError } from 'zod';

export interface ParsedTaskFile {
  frontmatter: TaskFrontmatter;
  description: string;
  criteria: Criterion[];
  journal: JournalEntry[];
}

export class TaskFileParseError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    super(errors.join('; '));
    this.name = 'TaskFileParseError';
    this.errors = errors;
  }
}

export function formatZodError(error: ZodError): string[] {
  return error.issues.map((issue) => {
    const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
    return `${path}${issue.message}`;
  });
}

const JOURNAL_HEADER =
  /^### (\S+) · (human|agent) · (note|comment|feedback|question|answer|report|status)\s*$/;

function normalizeNewlines(raw: string): string {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function sectionKind(line: string): 'description' | 'criteria' | 'journal' | null {
  const match = /^##\s+(.+?)\s*$/.exec(line);
  if (!match) return null;
  const name = match[1].toLowerCase();
  if (name === 'описание') return 'description';
  if (name === 'критерии готовности') return 'criteria';
  if (name === 'журнал') return 'journal';
  return null;
}

function parseMetaComment(
  line: string,
): Partial<Pick<JournalEntry, 'tools_used' | 'attachments'>> | null {
  const match = /^<!--\s*meta:\s*(\{.*\})\s*-->$/.exec(line.trim());
  if (!match) return null;
  try {
    const data: unknown = JSON.parse(match[1]);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const record = data as Record<string, unknown>;
    const result: Partial<Pick<JournalEntry, 'tools_used' | 'attachments'>> = {};
    if (Array.isArray(record.tools_used) && record.tools_used.every((v) => typeof v === 'string')) {
      result.tools_used = record.tools_used as string[];
    }
    if (
      Array.isArray(record.attachments) &&
      record.attachments.every((v) => typeof v === 'string')
    ) {
      result.attachments = record.attachments as string[];
    }
    return result;
  } catch {
    return null;
  }
}

function parseJournalLines(lines: string[], errors: string[]): JournalEntry[] {
  const entries: JournalEntry[] = [];
  let current: {
    time: string;
    actor: 'human' | 'agent';
    type: JournalEntry['type'];
    body: string[];
  } | null = null;
  const flush = (): void => {
    if (!current) return;
    const bodyLines = [...current.body];
    while (bodyLines.length > 0 && bodyLines[0].trim() === '') bodyLines.shift();
    while (bodyLines.length > 0 && bodyLines[bodyLines.length - 1].trim() === '') bodyLines.pop();
    let toolsUsed: string[] = [];
    let attachments: string[] = [];
    while (bodyLines.length > 0) {
      const meta = parseMetaComment(bodyLines[0]);
      if (!meta) break;
      toolsUsed = meta.tools_used ?? toolsUsed;
      attachments = meta.attachments ?? attachments;
      bodyLines.shift();
    }
    while (bodyLines.length > 0 && bodyLines[0].trim() === '') bodyLines.shift();
    entries.push({
      time: current.time,
      actor: current.actor,
      type: current.type,
      text: bodyLines.join('\n').trim(),
      tools_used: toolsUsed,
      attachments,
    });
    current = null;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const looksLikeEntryHeader = line.startsWith('### ') && line.includes(' · ');
    if (looksLikeEntryHeader) {
      flush();
      const match = JOURNAL_HEADER.exec(line);
      if (!match) {
        errors.push(
          `Журнал, строка ${i + 1}: заголовок записи должен иметь формат «### <ISO-время> · <human|agent> · <тип>»`,
        );
        continue;
      }
      const [, time, actor, type] = match;
      if (Number.isNaN(Date.parse(time))) {
        errors.push(`Журнал, строка ${i + 1}: некорректное время записи «${time}»`);
        continue;
      }
      current = {
        time,
        actor: actor as 'human' | 'agent',
        type: type as JournalEntry['type'],
        body: [],
      };
    } else if (current) {
      current.body.push(line);
    } else if (line.startsWith('### ')) {
      errors.push(
        `Журнал, строка ${i + 1}: заголовок записи должен иметь формат «### <ISO-время> · <human|agent> · <тип>»`,
      );
    } else if (line.trim() !== '') {
      errors.push(`Журнал: текст вне записи (строка ${i + 1}): «${line.slice(0, 60)}»`);
    }
  }
  flush();
  return entries;
}

/**
 * Parse a task markdown file (frontmatter + Описание / Критерии готовности / Журнал).
 * Throws TaskFileParseError when frontmatter or body structure is invalid.
 */
export function parseTaskFile(raw: string): ParsedTaskFile {
  const normalized = normalizeNewlines(raw);
  const errors: string[] = [];
  if (!/^---[ \t]*\n/.test(normalized)) {
    throw new TaskFileParseError(['Отсутствует frontmatter (блок --- ... --- в начале файла)']);
  }
  let parsed: matter.GrayMatterFile<string>;
  try {
    parsed = matter(normalized);
  } catch (error) {
    throw new TaskFileParseError([
      `Не удалось разобрать frontmatter: ${error instanceof Error ? error.message : String(error)}`,
    ]);
  }
  const fmResult = taskFrontmatterSchema.safeParse(parsed.data);
  if (!fmResult.success) {
    throw new TaskFileParseError(formatZodError(fmResult.error).map((e) => `frontmatter: ${e}`));
  }
  const frontmatter = fmResult.data;

  const lines = parsed.content.replace(/^\n+/, '').split('\n');
  const sections: Array<{ kind: 'description' | 'criteria' | 'journal'; lines: string[] }> = [];
  const preamble: string[] = [];
  let current: { kind: 'description' | 'criteria' | 'journal'; lines: string[] } | null = null;
  const seen = new Set<string>();

  for (const line of lines) {
    const kind = sectionKind(line);
    if (kind) {
      if (seen.has(kind)) {
        errors.push(`Раздел «${line.trim()}» встречается повторно`);
      }
      seen.add(kind);
      current = { kind, lines: [] };
      sections.push(current);
      continue;
    }
    if (current) current.lines.push(line);
    else preamble.push(line);
  }

  const descriptionParts: string[] = [];
  let criteria: Criterion[] = [];
  let journal: JournalEntry[] = [];

  const preambleText = preamble.join('\n').trim();
  if (preambleText) descriptionParts.push(preambleText);

  for (const section of sections) {
    if (section.kind === 'description') {
      descriptionParts.push(section.lines.join('\n').trim());
    } else if (section.kind === 'criteria') {
      const parsedCriteria: Criterion[] = [];
      section.lines.forEach((line, index) => {
        if (line.trim() === '') return;
        const match = /^- \[([ xX])\] (.+)$/.exec(line.trim());
        if (!match) {
          errors.push(
            `Критерии готовности, строка ${index + 1}: ожидается «- [ ] текст» или «- [x] текст», получено «${line.trim().slice(0, 60)}»`,
          );
          return;
        }
        parsedCriteria.push({ checked: match[1].toLowerCase() === 'x', text: match[2].trim() });
      });
      criteria = [...parsedCriteria];
    } else {
      journal = parseJournalLines(section.lines, errors);
    }
  }

  if (errors.length > 0) throw new TaskFileParseError(errors);

  return {
    frontmatter,
    description: descriptionParts.filter((part) => part !== '').join('\n\n'),
    criteria,
    journal,
  };
}

function serializeJournalEntry(entry: JournalEntry): string {
  const lines: string[] = [`### ${entry.time} · ${entry.actor} · ${entry.type}`];
  const meta: Record<string, string[]> = {};
  if (entry.tools_used.length > 0) meta.tools_used = entry.tools_used;
  if (entry.attachments.length > 0) meta.attachments = entry.attachments;
  if (Object.keys(meta).length > 0) {
    lines.push(`<!-- meta: ${JSON.stringify(meta)} -->`);
  }
  if (entry.text !== '') lines.push(entry.text);
  return lines.join('\n');
}

export interface TaskFileBody {
  description: string;
  criteria: Criterion[];
  journal: JournalEntry[];
}

/** Serialize a task to the canonical markdown format. */
export function serializeTaskFile(frontmatter: TaskFrontmatter, body: TaskFileBody): string {
  const data: Record<string, unknown> = {
    id: frontmatter.id,
    title: frontmatter.title,
    status: frontmatter.status,
    priority: frontmatter.priority,
    tags: frontmatter.tags,
    ai_allowed: frontmatter.ai_allowed,
    created_by: frontmatter.created_by,
    created_at: frontmatter.created_at,
    updated_at: frontmatter.updated_at,
    order: frontmatter.order,
    godot_refs: frontmatter.godot_refs,
    tool_hints: frontmatter.tool_hints,
    tool_hint_note: frontmatter.tool_hint_note,
    recurring_key: frontmatter.recurring_key,
  };
  const fm = matter.stringify('', data).trimEnd();
  const frontmatterBlock = fm.replace(/\n$/, '');
  const description = body.description.trim();

  const lines: string[] = [frontmatterBlock, '', '## Описание'];
  if (description !== '') lines.push(description);
  lines.push('', '## Критерии готовности');
  for (const criterion of body.criteria) {
    lines.push(`- [${criterion.checked ? 'x' : ' '}] ${criterion.text}`);
  }
  lines.push('', '## Журнал');
  for (const entry of body.journal) {
    lines.push(serializeJournalEntry(entry), '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** Validate a journal entry read from the wire (used by tests/tools). */
export function parseJournalEntry(value: unknown): JournalEntry {
  return journalEntrySchema.parse(value);
}
