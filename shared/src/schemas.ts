import { z } from 'zod';

export const STATUSES = ['inbox', 'todo', 'in_progress', 'review', 'blocked', 'done'] as const;
export const PRIORITIES = ['critical', 'high', 'normal', 'low'] as const;
export const TOOL_MODES = ['recommend', 'neutral', 'avoid'] as const;
export const JOURNAL_TYPES = [
  'note',
  'comment',
  'feedback',
  'question',
  'answer',
  'report',
  'status',
] as const;
export const ACTORS = ['human', 'agent'] as const;
export const HUMAN_JOURNAL_TYPES = ['comment', 'feedback', 'answer'] as const;
export const SNAPSHOT_TYPES = ['mcp', 'skill'] as const;
export const SNAPSHOT_STATUSES = ['available', 'unavailable'] as const;
export const RECURRING_EVERY = ['daily', 'weekly'] as const;

export type Status = (typeof STATUSES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type ToolMode = (typeof TOOL_MODES)[number];
export type JournalType = (typeof JOURNAL_TYPES)[number];
export type Actor = (typeof ACTORS)[number];
export type HumanJournalType = (typeof HUMAN_JOURNAL_TYPES)[number];
export type SnapshotItemType = (typeof SNAPSHOT_TYPES)[number];
export type SnapshotItemStatus = (typeof SNAPSHOT_STATUSES)[number];
export type RecurringEvery = (typeof RECURRING_EVERY)[number];

export const statusSchema = z.enum(STATUSES);
export const prioritySchema = z.enum(PRIORITIES);
export const toolModeSchema = z.enum(TOOL_MODES);
export const journalTypeSchema = z.enum(JOURNAL_TYPES);
export const actorSchema = z.enum(ACTORS);
export const humanJournalTypeSchema = z.enum(HUMAN_JOURNAL_TYPES);

/** Timestamp from YAML/JSON, normalised to a UTC ISO string. */
export const timestampSchema = z
  .preprocess(
    (value) => {
      if (value instanceof Date) return value;
      if (typeof value === 'string' || typeof value === 'number') return new Date(value);
      return value;
    },
    z.date({ error: 'некорректная дата' }),
  )
  .transform((date) => date.toISOString());

/** A card-level tool hint: a bare mode or an object with an optional `required` flag. */
export const toolHintEntrySchema = z.union([
  toolModeSchema,
  z.strictObject({
    mode: toolModeSchema,
    required: z.boolean().optional(),
  }),
]);

export const toolHintsSchema = z.record(z.string().min(1), toolHintEntrySchema);

export const taskFrontmatterSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().trim().min(1, 'заголовок обязателен'),
  status: statusSchema,
  priority: prioritySchema.default('normal'),
  tags: z.array(z.string().min(1)).default([]),
  ai_allowed: z.boolean().default(true),
  created_by: actorSchema,
  created_at: timestampSchema,
  updated_at: timestampSchema,
  order: z.number().finite().default(0),
  godot_refs: z.array(z.string()).default([]),
  tool_hints: toolHintsSchema.default({}),
  tool_hint_note: z.string().default(''),
  recurring_key: z.string().nullable().default(null),
});

export const criterionSchema = z.object({
  text: z.string().min(1),
  checked: z.boolean(),
});

export const journalEntrySchema = z.object({
  time: timestampSchema,
  actor: actorSchema,
  type: journalTypeSchema,
  text: z.string(),
  tools_used: z.array(z.string()).default([]),
  attachments: z.array(z.string()).default([]),
});

export const attachmentKindSchema = z.enum(['image', 'text', 'json', 'pdf']);

export const attachmentSchema = z.object({
  name: z.string(),
  /** Path relative to the tasks directory, e.g. `attachments/42/shot.png`. */
  path: z.string(),
  size: z.number().int().nonnegative(),
  mime: z.string(),
  kind: attachmentKindSchema,
  caption: z.string().optional(),
});

export const resolvedHintSchema = z.object({
  name: z.string(),
  mode: toolModeSchema,
  required: z.boolean(),
  note: z.string(),
  /** Which layer supplied the effective mode. */
  source: z.enum(['project', 'tag', 'card', 'default']),
});

export const taskViewSchema = z.object({
  id: z.number().int().positive(),
  title: z.string(),
  status: statusSchema,
  priority: prioritySchema,
  tags: z.array(z.string()),
  ai_allowed: z.boolean(),
  created_by: actorSchema,
  created_at: z.string(),
  updated_at: z.string(),
  order: z.number(),
  godot_refs: z.array(z.string()),
  tool_hints: toolHintsSchema,
  tool_hint_note: z.string(),
  recurring_key: z.string().nullable(),
  description: z.string(),
  criteria: z.array(criterionSchema),
  journal: z.array(journalEntrySchema),
  attachments: z.array(attachmentSchema),
  hints: z.array(resolvedHintSchema),
  fileName: z.string(),
  folder: z.enum(['items', 'items-private']),
  warnings: z.array(z.string()),
});

export const invalidTaskFileSchema = z.object({
  fileName: z.string(),
  folder: z.enum(['items', 'items-private']),
  error: z.string(),
});

export const taskListResultSchema = z.object({
  tasks: z.array(taskViewSchema),
  invalid: z.array(invalidTaskFileSchema),
});

// ── Tools snapshot ──────────────────────────────────────────────────────────

export const toolsSnapshotItemSchema = z.strictObject({
  name: z.string().min(1),
  type: z.enum(SNAPSHOT_TYPES),
  description: z.string().default(''),
  status: z.enum(SNAPSHOT_STATUSES).default('available'),
  tools: z.array(z.string().min(1)).optional(),
});

export const toolsSnapshotSchema = z
  .strictObject({
    schema_version: z.literal(1),
    generated_at: timestampSchema,
    generated_by: z.string().min(1),
    items: z.array(toolsSnapshotItemSchema),
  })
  .superRefine((snapshot, ctx) => {
    const seen = new Set<string>();
    snapshot.items.forEach((item, index) => {
      if (seen.has(item.name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index, 'name'],
          message: `инструмент «${item.name}» указан повторно`,
        });
      }
      seen.add(item.name);
      if (item.tools !== undefined && item.type !== 'mcp') {
        ctx.addIssue({
          code: 'custom',
          path: ['items', index, 'tools'],
          message: `поле tools допустимо только для type: mcp (${item.name})`,
        });
      }
    });
  });

export const toolsConfigToolSchema = z.object({
  mode: toolModeSchema.default('neutral'),
  note: z.string().default(''),
});

export const tagRuleValueSchema = z.union([
  z.array(z.string().min(1)),
  z.record(z.string().min(1), toolModeSchema),
]);

export const toolsConfigSchema = z.object({
  tools: z.record(z.string().min(1), toolsConfigToolSchema).default({}),
  tag_rules: z.record(z.string().min(1), tagRuleValueSchema).default({}),
});

// ── Recurring templates ─────────────────────────────────────────────────────

export const recurringTemplateSchema = z.object({
  key: z
    .string()
    .min(1)
    .regex(
      /^[A-Za-z0-9._-]+$/,
      'ключ может содержать латиницу, цифры, точку, дефис и подчёркивание',
    ),
  title: z.string().min(1),
  description: z.string().default(''),
  every: z.enum(RECURRING_EVERY),
  tags: z.array(z.string().min(1)).default([]),
  priority: prioritySchema.default('normal'),
  ai_allowed: z.boolean().default(true),
  enabled: z.boolean().default(true),
  criteria: z.array(z.string().min(1)).default([]),
});

export const recurringConfigSchema = z.object({
  templates: z.array(recurringTemplateSchema).default([]),
});

// ── Human API inputs ────────────────────────────────────────────────────────

export const createTaskHumanSchema = z.object({
  title: z.string().trim().min(1, 'заголовок обязателен').max(500),
  description: z.string().default(''),
  priority: prioritySchema.default('normal'),
  tags: z.array(z.string().min(1)).default([]),
  status: z.enum(['inbox', 'todo']).default('todo'),
  ai_allowed: z.boolean().default(true),
  criteria: z.array(z.string().min(1)).default([]),
  godot_refs: z.array(z.string()).default([]),
  tool_hints: toolHintsSchema.default({}),
  tool_hint_note: z.string().default(''),
});

export const updateTaskHumanSchema = z.object({
  title: z.string().trim().min(1, 'заголовок обязателен').max(500).optional(),
  description: z.string().optional(),
  priority: prioritySchema.optional(),
  tags: z.array(z.string().min(1)).optional(),
  ai_allowed: z.boolean().optional(),
  godot_refs: z.array(z.string()).optional(),
  tool_hints: toolHintsSchema.optional(),
  tool_hint_note: z.string().optional(),
  criteria: z.array(criterionSchema).optional(),
  order: z.number().finite().optional(),
});

export const moveTaskHumanSchema = z.object({
  status: statusSchema,
  order: z.number().finite().optional(),
});

export const addJournalHumanSchema = z.object({
  type: humanJournalTypeSchema,
  text: z.string().trim().min(1, 'текст записи обязателен'),
});

export const returnTaskHumanSchema = z.object({
  comment: z.string().trim().min(1, 'комментарий обязателен'),
});

export const answerTaskHumanSchema = z.object({
  answer: z.string().trim().min(1, 'ответ обязателен'),
});

export const bulkAiAllowedSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1),
  ai_allowed: z.boolean(),
});

// ── Agent (MCP) inputs ──────────────────────────────────────────────────────

export const listTasksSchema = z.object({
  status: statusSchema.optional(),
  tag: z.string().min(1).optional(),
  limit: z.number().int().positive().max(500).optional(),
});

export const agentCreateTaskSchema = z.object({
  title: z.string().trim().min(1, 'заголовок обязателен').max(500),
  description: z.string().default(''),
  priority: prioritySchema.default('normal'),
  tags: z.array(z.string().min(1)).default([]),
  criteria: z.array(z.string().min(1)).default([]),
  godot_refs: z.array(z.string()).default([]),
  force: z.boolean().default(false),
});

export const agentClaimTaskSchema = z.object({
  id: z.number().int().positive(),
});

export const agentAddNoteSchema = z.object({
  id: z.number().int().positive(),
  text: z.string().trim().min(1, 'текст заметки обязателен'),
  tools_used: z.array(z.string().min(1)).default([]),
});

export const agentCheckCriterionSchema = z.object({
  id: z.number().int().positive(),
  index: z.number().int().positive(),
  checked: z.boolean().default(true),
});

export const agentAttachSchema = z.object({
  id: z.number().int().positive(),
  path: z.string().min(1),
  caption: z.string().optional(),
});

export const agentSubmitForReviewSchema = z.object({
  id: z.number().int().positive(),
  summary: z.string().trim().min(1, 'отчёт обязателен'),
  attachment_paths: z.array(z.string().min(1)).default([]),
});

export const agentBlockTaskSchema = z.object({
  id: z.number().int().positive(),
  question: z.string().trim().min(1, 'вопрос обязателен'),
});

export const getTaskSchema = z.object({
  id: z.number().int().positive(),
});

export type TaskFrontmatter = z.infer<typeof taskFrontmatterSchema>;
export type ToolHintEntry = z.infer<typeof toolHintEntrySchema>;
export type ToolHintsRaw = z.infer<typeof toolHintsSchema>;
export type Criterion = z.infer<typeof criterionSchema>;
export type JournalEntry = z.infer<typeof journalEntrySchema>;
export type Attachment = z.infer<typeof attachmentSchema>;
export type ResolvedHint = z.infer<typeof resolvedHintSchema>;
export type TaskView = z.infer<typeof taskViewSchema>;
export type InvalidTaskFile = z.infer<typeof invalidTaskFileSchema>;
export type TaskListResult = z.infer<typeof taskListResultSchema>;
export type ToolsSnapshotItem = z.infer<typeof toolsSnapshotItemSchema>;
export type ToolsSnapshot = z.infer<typeof toolsSnapshotSchema>;
export type ToolsConfigTool = z.infer<typeof toolsConfigToolSchema>;
export type TagRuleValue = z.infer<typeof tagRuleValueSchema>;
export type ToolsConfig = z.infer<typeof toolsConfigSchema>;
export type RecurringTemplate = z.infer<typeof recurringTemplateSchema>;
export type RecurringConfig = z.infer<typeof recurringConfigSchema>;
export type CreateTaskHumanInput = z.infer<typeof createTaskHumanSchema>;
export type UpdateTaskHumanInput = z.infer<typeof updateTaskHumanSchema>;
export type MoveTaskHumanInput = z.infer<typeof moveTaskHumanSchema>;
export type CreateTaskAgentInput = z.infer<typeof agentCreateTaskSchema>;
