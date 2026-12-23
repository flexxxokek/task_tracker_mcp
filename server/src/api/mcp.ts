import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { prioritySchema, statusSchema } from '@task-tracker/shared';
import { TrackerError } from '../errors.js';
import type { Logger } from '../logger.js';
import type { WorkspaceRuntime } from '../workspace.js';
import type { WorkspaceManager } from '../workspaces.js';

interface ToolResult {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

const WORKSPACE_PARAM = z
  .string()
  .min(1)
  .optional()
  .describe(
    'id workspace (см. list_workspaces). Если не указан — используется активный workspace, выбранный человеком в интерфейсе трекера',
  );

const SERVER_INSTRUCTIONS = `Трекер задач проекта. Трекер может содержать несколько workspace (проектов): list_workspaces возвращает их список, пути проектов, активный workspace и историю недавних. Активный workspace выбирает человек в интерфейсе трекера; если параметр workspace не передан, инструменты работают с активным workspace. Если пользователь работает над конкретным проектом, передавай workspace=<id> в вызовы инструментов. Когда пользователь пишет «начинай» (возможно с указанием workspace и тега), вызывай claim_next_task с этими параметрами и работай только над полученной задачей. Если в команде указана конкретная задача (например «Начинай (workspace: game, задача: #42)»), вызывай claim_task с id=42. Ход работы фиксируй через add_note (указывая tools_used). Рекомендации по инструментам и скилам даются непосредственно в описании задачи.

ОБЯЗАТЕЛЬНОЕ ПРАВИЛО ПРО BLOCK_TASK: block_task — единственный способ задать человеку вопрос по задаче. Вызывай его сразу и обязательно, если для продолжения не хватает данных, MCP-инструмента/скила, доступа или требуется решение человека: открытые вопросы или варианты без выбранного в описании/доках, тег needs-decision, продуктовый/дизайнерский/балансовый выбор, противоречия в требованиях, нечем проверить критерий. Не выбирай вариант сам, не делай молчаливых допущений (если пишешь «допущение», «выбран вариант», «предположение», «предложение» — это повод вызвать block_task), не задавай вопрос только в чате и не оставляй задачу in_progress: после block_task не продолжай работу над этой задачей и жди ответа человека (задача вернётся в todo с записью answer); если пользователь поручил очередь задач — переходи к следующей задаче очереди. Не вызывай submit_for_review, если остались открытые вопросы: из review агент уже не может перевести задачу в blocked. Ответ claim_next_task/claim_task содержит поле reminder с этим правилом.

Если задача возвращена на доработку (в журнале есть feedback) — при взятии в работу добавь недостающие требования из комментария в критерии готовности через add_criterion (это очень желательная практика), затем отмечай критерии через check_criterion. Если по ходу работы появились новые проверяемые требования, тоже добавляй их через add_criterion. Перед завершением отметь критерии через check_criterion, прикрепи результат через attach и вызови submit_for_review с отчётом. Побочные находки заноси через create_task (только в Inbox), не выполняй их сам. Никогда не переводи задачу в done, не удаляй задачи и не меняй ai_allowed. Не читай и не редактируй папку tasks/ напрямую — только через инструменты трекера.`;

/**
 * Create an MCP server instance with all tracker tools bound to the
 * workspace manager. A fresh instance is created per stateless HTTP request.
 */
export function createMcpServer(manager: WorkspaceManager, logger: Logger): McpServer {
  const server = new McpServer(
    { name: 'task-tracker', version: '1.1.0' },
    { instructions: SERVER_INSTRUCTIONS },
  );

  async function runTool(
    name: string,
    workspaceArg: string | undefined,
    taskId: number | undefined,
    fn: (runtime: WorkspaceRuntime) => Promise<unknown>,
  ): Promise<ToolResult> {
    let runtime: WorkspaceRuntime | undefined;
    try {
      runtime = manager.resolveForAgent(workspaceArg);
      const result = await fn(runtime);
      runtime.service.logAgentCall(name, taskId, 'ok');
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    } catch (error) {
      if (error instanceof TrackerError) {
        if (runtime) {
          runtime.service.logAgentCall(name, taskId, 'error', error.code);
        } else {
          logger.info('mcp call', {
            actor: 'agent',
            tool: name,
            task_id: taskId ?? null,
            outcome: 'error',
            code: error.code,
            detail: error.message,
          });
        }
        return { isError: true, content: [{ type: 'text', text: error.message }] };
      }
      logger.error('mcp tool failed', {
        tool: name,
        error: error instanceof Error ? error.message : String(error),
      });
      return {
        isError: true,
        content: [
          {
            type: 'text',
            text: 'Внутренняя ошибка трекера. Повтори вызов позже или сообщи пользователю.',
          },
        ],
      };
    }
  }

  server.registerTool(
    'list_workspaces',
    {
      title: 'Список workspace',
      description:
        'Возвращает workspace трекера: id, имя, путь проекта, активный ли он, количество задач по статусам и время последнего открытия, а также историю недавних workspace. Активный workspace использует агент, если параметр workspace не передан.',
      inputSchema: {},
    },
    async () => {
      try {
        const data = await manager.listWorkspaces();
        logger.info('mcp call', {
          actor: 'agent',
          tool: 'list_workspaces',
          task_id: null,
          outcome: 'ok',
        });
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      } catch (error) {
        logger.error('mcp tool failed', {
          tool: 'list_workspaces',
          error: error instanceof Error ? error.message : String(error),
        });
        return {
          isError: true,
          content: [{ type: 'text', text: 'Не удалось получить список workspace.' }],
        };
      }
    },
  );

  server.registerTool(
    'claim_next_task',
    {
      title: 'Взять следующую задачу',
      description:
        'Атомарно берёт следующую задачу из todo (только доступные ИИ, при необходимости с указанным тегом) по приоритету critical→low, затем по order, затем по id, переводит её в in_progress и возвращает полный контекст: описание, критерии, журнал, godot_refs, вложения, отдельный блок feedback/answer (если задача возвращалась). Если задач нет или у агента уже есть задача в in_progress — возвращает понятное сообщение. workspace — id workspace; по умолчанию активный.',
      inputSchema: {
        workspace: WORKSPACE_PARAM,
        tag: z.string().min(1).optional().describe('Взять задачу только с этим тегом'),
      },
    },
    async (args) =>
      runTool('claim_next_task', args.workspace, undefined, (rt) =>
        rt.service.agentClaimNext({ tag: args.tag }),
      ),
  );

  server.registerTool(
    'claim_task',
    {
      title: 'Взять конкретную задачу',
      description:
        'Берёт конкретную доступную ИИ задачу из todo по id (например, когда человек написал «Начинай (workspace: …, задача: #42)» или нажал «Отдать агенту» в карточке), переводит её в in_progress и возвращает тот же полный контекст, что и claim_next_task: описание, критерии, журнал, godot_refs, вложения, отдельный блок feedback/answer. Соблюдает правило «не более одной задачи в in_progress»; если задача не в todo, скрыта или уже есть другая задача в работе — возвращает понятное сообщение. workspace — id workspace; по умолчанию активный.',
      inputSchema: {
        workspace: WORKSPACE_PARAM,
        id: z.number().int().positive().describe('id конкретной задачи из todo'),
      },
    },
    async (args) =>
      runTool('claim_task', args.workspace, args.id, (rt) =>
        rt.service.agentClaimTask({ id: args.id }),
      ),
  );

  server.registerTool(
    'list_tasks',
    {
      title: 'Список задач',
      description:
        'Краткий список доступных агенту задач workspace (id, заголовок, статус, приоритет, теги). Скрытые задачи (ai_allowed=false) никогда не возвращаются. workspace — id workspace; по умолчанию активный.',
      inputSchema: {
        workspace: WORKSPACE_PARAM,
        status: statusSchema.optional().describe('Фильтр по статусу'),
        tag: z.string().min(1).optional().describe('Фильтр по тегу'),
        limit: z
          .number()
          .int()
          .positive()
          .max(500)
          .optional()
          .describe('Максимум задач (по умолчанию 100)'),
      },
    },
    async (args) =>
      runTool('list_tasks', args.workspace, undefined, (rt) =>
        rt.service.agentListTasks({ status: args.status, tag: args.tag, limit: args.limit }),
      ),
  );

  server.registerTool(
    'get_task',
    {
      title: 'Полная карточка задачи',
      description:
        'Полная карточка доступной задачи workspace: описание, критерии, журнал, godot_refs, вложения. Для скрытой или несуществующей задачи возвращает одинаковую ошибку «не найдена». workspace — id workspace; по умолчанию активный.',
      inputSchema: {
        workspace: WORKSPACE_PARAM,
        id: z.number().int().positive().describe('id задачи'),
      },
    },
    async (args) =>
      runTool('get_task', args.workspace, args.id, (rt) =>
        rt.service.agentGetTask({ id: args.id }),
      ),
  );

  server.registerTool(
    'create_task',
    {
      title: 'Создать задачу',
      description:
        'Создаёт новую задачу в Inbox workspace (created_by=agent, ai_allowed=true). Перед созданием ищет похожие заголовки среди видимых задач; при совпадении отказывает и возвращает похожие id. Повтор с force=true создаёт задачу. Используй для побочных находок, а не для выполнения работы. workspace — id workspace; по умолчанию активный.',
      inputSchema: {
        workspace: WORKSPACE_PARAM,
        title: z.string().min(1).describe('Заголовок задачи'),
        description: z.string().optional().describe('Описание в markdown'),
        priority: prioritySchema.optional().describe('Приоритет (по умолчанию normal)'),
        tags: z.array(z.string().min(1)).optional().describe('Теги'),
        criteria: z.array(z.string().min(1)).optional().describe('Критерии готовности'),
        godot_refs: z.array(z.string()).optional().describe('Ссылки res://...'),
        force: z.boolean().optional().describe('Создать несмотря на похожие задачи'),
      },
    },
    async (args) => {
      const { workspace, ...input } = args;
      return runTool('create_task', workspace, undefined, (rt) =>
        rt.service.agentCreateTask(input),
      );
    },
  );

  server.registerTool(
    'add_note',
    {
      title: 'Добавить заметку в журнал',
      description:
        'Добавляет запись типа note в журнал задачи workspace. Доступно для задач в todo, in_progress и review. Журнал append-only: прошлые записи изменить нельзя. Список использованных инструментов сохраняется в записи. workspace — id workspace; по умолчанию активный.',
      inputSchema: {
        workspace: WORKSPACE_PARAM,
        id: z.number().int().positive().describe('id задачи'),
        text: z.string().min(1).describe('Текст заметки'),
        tools_used: z
          .array(z.string().min(1))
          .optional()
          .describe('Имена инструментов, которые использовались'),
      },
    },
    async (args) => {
      const { workspace, ...input } = args;
      return runTool('add_note', workspace, args.id, (rt) => rt.service.agentAddNote(input));
    },
  );

  server.registerTool(
    'add_criterion',
    {
      title: 'Добавить критерий готовности',
      description:
        'Добавляет новый неотмеченный критерий готовности в задачу workspace в статусе in_progress (возвращает added, index и полный список criteria; повтор с тем же текстом идемпотентен — added:false). ОЧЕНЬ ЖЕЛАТЕЛЬНАЯ ПРАКТИКА: при возврате задачи на доработку (в журнале есть feedback) обязательно добавь сюда новые требования из комментария возврата, которых ещё нет в критериях, и отмечай их через check_criterion. Также добавляй новые проверяемые требования, выяснившиеся по ходу работы. workspace — id workspace; по умолчанию активный.',
      inputSchema: {
        workspace: WORKSPACE_PARAM,
        id: z.number().int().positive().describe('id задачи'),
        text: z.string().min(1).describe('Формулировка нового критерия готовности'),
      },
    },
    async (args) => {
      const { workspace, ...input } = args;
      return runTool('add_criterion', workspace, args.id, (rt) =>
        rt.service.agentAddCriterion(input),
      );
    },
  );

  server.registerTool(
    'check_criterion',
    {
      title: 'Отметить критерий готовности',
      description:
        'Отмечает (или снимает отметку) критерий готовности по порядковому номеру с 1. Доступно только для задачи в in_progress. workspace — id workspace; по умолчанию активный.',
      inputSchema: {
        workspace: WORKSPACE_PARAM,
        id: z.number().int().positive().describe('id задачи'),
        index: z.number().int().positive().describe('Номер критерия с 1'),
        checked: z.boolean().optional().describe('Отметить (true, по умолчанию) или снять (false)'),
      },
    },
    async (args) => {
      const { workspace, ...input } = args;
      return runTool('check_criterion', workspace, args.id, (rt) =>
        rt.service.agentCheckCriterion(input),
      );
    },
  );

  server.registerTool(
    'attach',
    {
      title: 'Прикрепить файл',
      description:
        'Копирует файл из проекта workspace в attachments/<id>/ задачи. Путь должен находиться внутри PROJECT_DIR этого workspace (относительные пути считаются от PROJECT_DIR); файлы из папки задач прикреплять нельзя. Доступно для задач в todo, in_progress и review. Разрешены изображения, текст, json, pdf; лимит размера 10 МБ. Возвращает относительный путь для add_note/submit_for_review. workspace — id workspace; по умолчанию активный.',
      inputSchema: {
        workspace: WORKSPACE_PARAM,
        id: z.number().int().positive().describe('id задачи'),
        path: z.string().min(1).describe('Путь к файлу внутри проекта workspace'),
        caption: z.string().optional().describe('Подпись к вложению'),
      },
    },
    async (args) => {
      const { workspace, ...input } = args;
      return runTool('attach', workspace, args.id, (rt) => rt.service.agentAttach(input));
    },
  );

  server.registerTool(
    'submit_for_review',
    {
      title: 'Отправить на проверку',
      description:
        'Переводит задачу workspace из in_progress в review и пишет запись report с отчётом и ссылками на вложения. Отчёт обязателен. Перед вызовом убедись, что не осталось открытых вопросов и решений, требующих человека: если есть — нужен block_task (после перевода в review агент уже не сможет заблокировать задачу). Если есть невыполненные критерии, возвращает предупреждение, но отправка не блокируется. Закрыть задачу (done) может только человек. workspace — id workspace; по умолчанию активный.',
      inputSchema: {
        workspace: WORKSPACE_PARAM,
        id: z.number().int().positive().describe('id задачи'),
        summary: z.string().min(1).describe('Отчёт о выполненной работе'),
        attachment_paths: z
          .array(z.string().min(1))
          .optional()
          .describe('Пути вложений из attach (например attachments/42/screenshot.png)'),
      },
    },
    async (args) => {
      const { workspace, ...input } = args;
      return runTool('submit_for_review', workspace, args.id, (rt) =>
        rt.service.agentSubmitForReview(input),
      );
    },
  );

  server.registerTool(
    'block_task',
    {
      title: 'Заблокировать задачу и задать вопрос человеку',
      description:
        'Единственный способ задать человеку вопрос по задаче: переводит задачу workspace из in_progress в blocked и записывает вопрос (тип question). Вызывай ОБЯЗАТЕЛЬНО и сразу, как только дальнейшая работа требует решения человека или внешних данных: открытые вопросы/варианты без выбранного в описании или доках, тег needs-decision, продуктовый/дизайнерский/балансовый выбор, противоречия в требованиях, не хватает MCP-инструмента/скила/доступа/данных, нечем проверить критерий. Не выбирай вариант сам, не делай молчаливых допущений и не ограничивайся вопросом в чате: собираешься написать «допущение», «выбран вариант», «предположение» или «предложение» — сначала block_task. Задай один конкретный вопрос с контекстом/вариантами. После вызова не продолжай работу над этой задачей и жди ответа человека: он ответит — задача вернётся в todo с записью answer, и её возьмут заново. Если пользователь поручил очередь задач — переходи к следующей задаче очереди. Не вызывай submit_for_review для заблокированной задачи. workspace — id workspace; по умолчанию активный.',
      inputSchema: {
        workspace: WORKSPACE_PARAM,
        id: z.number().int().positive().describe('id задачи'),
        question: z.string().min(1).describe('Конкретный вопрос человеку'),
      },
    },
    async (args) => {
      const { workspace, ...input } = args;
      return runTool('block_task', workspace, args.id, (rt) => rt.service.agentBlockTask(input));
    },
  );

  return server;
}

/** Handle one stateless Streamable HTTP MCP request. */
export async function handleMcpRequest(
  request: Request,
  manager: WorkspaceManager,
  logger: Logger,
): Promise<Response> {
  const server = createMcpServer(manager, logger);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    try {
      await server.close();
    } catch {
      // ignore close errors; the response is already produced
    }
  }
}
