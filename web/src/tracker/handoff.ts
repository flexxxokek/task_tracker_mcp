/** Prompt templates, persistence and placeholder rendering for agent handoff. */

export const HANDOFF_PROMPT_KEY = 'tt-handoff-prompt-template';
export const BATCH_HANDOFF_PROMPT_KEY = 'tt-handoff-batch-prompt-template';
export const HANDOFF_PRESET_KEY = 'tt-handoff-agent-preset';
export const BUILTIN_PRESETS = ['standard', 'chat', 'ptc', 'minimal', 'cordis'];

export const DEFAULT_HANDOFF_PROMPT = `Начинай (workspace: {{workspace}}, задача: #{{taskId}}).
Задача #{{taskId}} «{{title}}». Возьми именно её через claim_task(id={{taskId}}, workspace="{{workspace}}") и выполни по инструкциям трекера из AGENTS.md. Не переводи задачу в done — по завершении приложи результат и вызови submit_for_review.

Если задача возвращена на доработку (в журнале есть feedback) и в комментарии возврата есть новые требования, которых ещё нет в критериях готовности, ОБЯЗАТЕЛЬНО добавь их через add_criterion(id={{taskId}}, text="...") до завершения работы — это очень желательная практика; затем отмечай критерии через check_criterion.

Если для выполнения не хватает данных, MCP-инструмента/скила, доступа или нужно решение человека (открытые вопросы или варианты без выбранного в описании/доках, тег needs-decision, продуктовый/дизайнерский/балансовый выбор) — ОБЯЗАТЕЛЬНО вызови block_task(id={{taskId}}, question="...") с одним конкретным вопросом и не продолжай работу над этой задачей. Не выбирай вариант сам, не делай молчаливых допущений, не задавай вопрос только в чате и не оставляй задачу in_progress. Перед submit_for_review убедись, что открытых вопросов не осталось.`;

export const DEFAULT_BATCH_HANDOFF_PROMPT = `Начинай (workspace: {{workspace}}). Передаю тебе все доступные ИИ задачи из Todo в workspace «{{workspaceName}}» ({{count}} шт.):
{{tasks}}

Обрабатывай задачи по очереди, в указанном порядке: для каждой задачи вызывай claim_task с её id и workspace="{{workspace}}", выполняй её по инструкциям трекера из AGENTS.md, отмечай критерии, прикладывай результат и вызывай submit_for_review. Не переводи задачи в done и не бери следующую, пока не отправил текущую на проверку.

Если задача возвращена на доработку (в журнале есть feedback) и в комментарии возврата есть новые требования, которых ещё нет в критериях готовности, ОБЯЗАТЕЛЬНО добавь их через add_criterion до завершения работы — это очень желательная практика; затем отмечай критерии через check_criterion.

Если для задачи не хватает данных, MCP-инструмента/скила, доступа или нужно решение человека (открытые вопросы или варианты без выбранного в описании/доках, тег needs-decision, продуктовый/дизайнерский/балансовый выбор) — ОБЯЗАТЕЛЬНО вызови block_task с её id и одним конкретным вопросом, не продолжай работу над этой задачей и переходи к следующей задаче из списка. Не выбирай вариант сам, не делай молчаливых допущений, не задавай вопрос только в чате и не оставляй задачу in_progress. В конце перечисли, какие задачи заблокированы и ждут ответа человека.`;

const LEGACY_HANDOFF_PROMPTS = new Set([
  `Начинай (workspace: {{workspace}}, задача: #{{taskId}}).
Задача #{{taskId}} «{{title}}». Возьми именно её через claim_task(id={{taskId}}, workspace="{{workspace}}") и выполни по инструкциям трекера из AGENTS.md. Не переводи задачу в done — по завершении приложи результат и вызови submit_for_review.

Если для выполнения не хватает данных, MCP-инструмента/скила, доступа или нужно решение человека (открытые вопросы или варианты без выбранного в описании/доках, тег needs-decision, продуктовый/дизайнерский/балансовый выбор) — ОБЯЗАТЕЛЬНО вызови block_task(id={{taskId}}, question="...") с одним конкретным вопросом и не продолжай работу над этой задачей. Не выбирай вариант сам, не делай молчаливых допущений, не задавай вопрос только в чате и не оставляй задачу in_progress. Перед submit_for_review убедись, что открытых вопросов не осталось.`,
  `Начинай (workspace: {{workspace}}, задача: #{{taskId}}).
Задача #{{taskId}} «{{title}}». Возьми именно её через claim_task(id={{taskId}}, workspace="{{workspace}}") и выполни по инструкциям трекера из AGENTS.md. Не переводи задачу в done — по завершении приложи результат и вызови submit_for_review.`,
  `Начинай (workspace: {{workspace}}, задача: #{{taskId}}).
Задача #{{taskId}} «{{title}}». Возьми именно её через claim_task(id={{taskId}}, workspace="{{workspace}}") и выполни по инструкциям трекера из AGENTS.md. Не переводи задачу в done — по завершении приложи результат и вызови submit_for_review.

Если для выполнения не хватает данных, MCP-инструмента/скила, доступа или нужно решение человека (открытые вопросы или варианты без выбранного в описании/доках, тег needs-decision, продуктовый/дизайнерский/балансовый выбор) — ОБЯЗАТЕЛЬНО вызови block_task(id={{taskId}}, question="...") с одним конкретным вопросом и остановись. Не выбирай вариант сам, не делай молчаливых допущений, не задавай вопрос только в чате и не оставляй задачу in_progress. Перед submit_for_review убедись, что открытых вопросов не осталось.`,
]);

const LEGACY_BATCH_HANDOFF_PROMPTS = new Set([
  `Начинай (workspace: {{workspace}}). Передаю тебе все доступные ИИ задачи из Todo в workspace «{{workspaceName}}» ({{count}} шт.):
{{tasks}}

Обрабатывай задачи по очереди, в указанном порядке: для каждой задачи вызывай claim_task с её id и workspace="{{workspace}}", выполняй её по инструкциям трекера из AGENTS.md, отмечай критерии, прикладывай результат и вызывай submit_for_review. Не переводи задачи в done и не бери следующую, пока не отправил текущую на проверку.

Если для задачи не хватает данных, MCP-инструмента/скила, доступа или нужно решение человека (открытые вопросы или варианты без выбранного в описании/доках, тег needs-decision, продуктовый/дизайнерский/балансовый выбор) — ОБЯЗАТЕЛЬНО вызови block_task с её id и одним конкретным вопросом, не продолжай работу над этой задачей и переходи к следующей задаче из списка. Не выбирай вариант сам, не делай молчаливых допущений, не задавай вопрос только в чате и не оставляй задачу in_progress. В конце перечисли, какие задачи заблокированы и ждут ответа человека.`,
]);

export function readStoredSetting(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStoredSetting(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // storage can be unavailable in sandboxed frames
  }
}

export function initialHandoffTemplate(): string {
  const stored = readStoredSetting(HANDOFF_PROMPT_KEY);
  if (!stored || LEGACY_HANDOFF_PROMPTS.has(stored)) return DEFAULT_HANDOFF_PROMPT;
  return stored;
}

export function initialBatchHandoffTemplate(): string {
  const stored = readStoredSetting(BATCH_HANDOFF_PROMPT_KEY);
  if (!stored || LEGACY_BATCH_HANDOFF_PROMPTS.has(stored)) return DEFAULT_BATCH_HANDOFF_PROMPT;
  return stored;
}

/** Replace the supported {{placeholders}} in a single-task handoff template. */
export function renderHandoffPrompt(
  template: string,
  vars: { workspaceId: string; workspaceName: string; taskId: number; title: string },
): string {
  const values: Record<string, string> = {
    workspace: vars.workspaceId,
    workspaceName: vars.workspaceName,
    taskId: String(vars.taskId),
    title: vars.title,
  };
  return template.replace(
    /\{\{\s*(workspace|workspaceName|taskId|title)\s*\}\}/g,
    (match, name: string) => values[name] ?? match,
  );
}

export function formatHandoffTaskList(
  tasks: Array<{ id: number; title: string; priority: string }>,
): string {
  return tasks
    .map((task, index) => `${index + 1}. #${task.id} [${task.priority}] «${task.title}»`)
    .join('\n');
}

/** Replace the supported {{placeholders}} in a batch handoff template. */
export function renderBatchHandoffPrompt(
  template: string,
  vars: {
    workspaceId: string;
    workspaceName: string;
    tasks: Array<{ id: number; title: string; priority: string }>;
  },
): string {
  const values: Record<string, string> = {
    workspace: vars.workspaceId,
    workspaceName: vars.workspaceName,
    count: String(vars.tasks.length),
    tasks: formatHandoffTaskList(vars.tasks),
  };
  return template.replace(
    /\{\{\s*(workspace|workspaceName|count|tasks)\s*\}\}/g,
    (match, name: string) => values[name] ?? match,
  );
}
