import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import {
  prioritySchema,
  statusSchema,
  type JournalType,
  type Priority,
  type Status,
} from '@task-tracker/shared';
import { TrackerError } from '../errors.js';
import type { Logger } from '../logger.js';
import type { TrackerService } from '../core/service.js';

interface ToolResult {
  [key: string]: unknown;
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

const SERVER_INSTRUCTIONS = `Трекер задач проекта. Когда пользователь пишет «начинай», вызывай claim_next_task и работай только над полученной задачей. Ход работы фиксируй через add_note (указывая tools_used). Следуй блоку «Инструменты» из ответа claim_next_task: если рекомендованного инструмента нет в сессии, вызови block_task, а не импровизируй. Перед завершением отметь критерии через check_criterion, прикрепи результат через attach и вызови submit_for_review с отчётом. Побочные находки заноси через create_task (только в Inbox), не выполняй их сам. Никогда не переводи задачу в done, не удаляй задачи и не меняй ai_allowed. Не читай и не редактируй папку tasks/ напрямую — только через инструменты трекера.`;

/**
 * Create an MCP server instance with all tracker tools bound to the service.
 * A fresh instance is created per stateless HTTP request.
 */
export function createMcpServer(service: TrackerService, logger: Logger): McpServer {
  const server = new McpServer(
    { name: 'task-tracker', version: '1.0.0' },
    { instructions: SERVER_INSTRUCTIONS },
  );

  async function runTool(
    name: string,
    taskId: number | undefined,
    fn: () => Promise<unknown>,
  ): Promise<ToolResult> {
    try {
      const result = await fn();
      service.logAgentCall(name, taskId, 'ok');
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    } catch (error) {
      if (error instanceof TrackerError) {
        service.logAgentCall(name, taskId, 'error', error.code);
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
    'claim_next_task',
    {
      title: 'Взять следующую задачу',
      description:
        'Атомарно берёт следующую задачу из todo (только доступные ИИ, при необходимости с указанным тегом) по приоритету critical→low, затем по order, затем по id, переводит её в in_progress и возвращает полный контекст: описание, критерии, журнал, godot_refs, вложения, отдельный блок feedback/answer (если задача возвращалась) и блок «Инструменты» с рекомендациями и предупреждениями. Если задач нет или у агента уже есть задача в in_progress — возвращает понятное сообщение.',
      inputSchema: {
        tag: z.string().min(1).optional().describe('Взять задачу только с этим тегом'),
      },
    },
    async (args) => runTool('claim_next_task', undefined, () => service.agentClaimNext(args)),
  );

  server.registerTool(
    'list_tasks',
    {
      title: 'Список задач',
      description:
        'Краткий список доступных агенту задач (id, заголовок, статус, приоритет, теги). Скрытые задачи (ai_allowed=false) никогда не возвращаются.',
      inputSchema: {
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
    async (args) => runTool('list_tasks', undefined, () => service.agentListTasks(args)),
  );

  server.registerTool(
    'get_task',
    {
      title: 'Полная карточка задачи',
      description:
        'Полная карточка доступной задачи: описание, критерии, журнал, godot_refs, вложения, подсказки по инструментам. Для скрытой или несуществующей задачи возвращает одинаковую ошибку «не найдена».',
      inputSchema: {
        id: z.number().int().positive().describe('id задачи'),
      },
    },
    async (args) => runTool('get_task', args.id, () => service.agentGetTask(args)),
  );

  server.registerTool(
    'create_task',
    {
      title: 'Создать задачу',
      description:
        'Создаёт новую задачу в Inbox (created_by=agent, ai_allowed=true). Перед созданием ищет похожие заголовки среди видимых задач; при совпадении отказывает и возвращает похожие id. Повтор с force=true создаёт задачу. Используй для побочных находок, а не для выполнения работы.',
      inputSchema: {
        title: z.string().min(1).describe('Заголовок задачи'),
        description: z.string().optional().describe('Описание в markdown'),
        priority: prioritySchema.optional().describe('Приоритет (по умолчанию normal)'),
        tags: z.array(z.string().min(1)).optional().describe('Теги'),
        criteria: z.array(z.string().min(1)).optional().describe('Критерии готовности'),
        godot_refs: z.array(z.string()).optional().describe('Ссылки res://...'),
        force: z.boolean().optional().describe('Создать несмотря на похожие задачи'),
      },
    },
    async (args) => runTool('create_task', undefined, () => service.agentCreateTask(args)),
  );

  server.registerTool(
    'add_note',
    {
      title: 'Добавить заметку в журнал',
      description:
        'Добавляет запись типа note в журнал задачи. Доступно для задач в todo, in_progress и review. Журнал append-only: прошлые записи изменить нельзя. Список использованных инструментов сохраняется в записи.',
      inputSchema: {
        id: z.number().int().positive().describe('id задачи'),
        text: z.string().min(1).describe('Текст заметки'),
        tools_used: z
          .array(z.string().min(1))
          .optional()
          .describe('Имена инструментов, которые использовались'),
      },
    },
    async (args) => runTool('add_note', args.id, () => service.agentAddNote(args)),
  );

  server.registerTool(
    'check_criterion',
    {
      title: 'Отметить критерий готовности',
      description:
        'Отмечает (или снимает отметку) критерий готовности по порядковому номеру с 1. Доступно только для задачи в in_progress.',
      inputSchema: {
        id: z.number().int().positive().describe('id задачи'),
        index: z.number().int().positive().describe('Номер критерия с 1'),
        checked: z.boolean().optional().describe('Отметить (true, по умолчанию) или снять (false)'),
      },
    },
    async (args) => runTool('check_criterion', args.id, () => service.agentCheckCriterion(args)),
  );

  server.registerTool(
    'attach',
    {
      title: 'Прикрепить файл',
      description:
        'Копирует файл из проекта в attachments/<id>/ задачи. Путь должен находиться внутри PROJECT_DIR (относительные пути считаются от PROJECT_DIR); файлы из папки задач прикреплять нельзя. Доступно для задач в todo, in_progress и review. Разрешены изображения, текст, json, pdf; лимит размера 10 МБ. Возвращает относительный путь для add_note/submit_for_review.',
      inputSchema: {
        id: z.number().int().positive().describe('id задачи'),
        path: z.string().min(1).describe('Путь к файлу внутри PROJECT_DIR'),
        caption: z.string().optional().describe('Подпись к вложению'),
      },
    },
    async (args) => runTool('attach', args.id, () => service.agentAttach(args)),
  );

  server.registerTool(
    'submit_for_review',
    {
      title: 'Отправить на проверку',
      description:
        'Переводит задачу из in_progress в review и пишет запись report с отчётом и ссылками на вложения. Отчёт обязателен. Если есть невыполненные критерии, возвращает предупреждение, но отправка не блокируется. Закрыть задачу (done) может только человек.',
      inputSchema: {
        id: z.number().int().positive().describe('id задачи'),
        summary: z.string().min(1).describe('Отчёт о выполненной работе'),
        attachment_paths: z
          .array(z.string().min(1))
          .optional()
          .describe('Пути вложений из attach (например attachments/42/screenshot.png)'),
      },
    },
    async (args) => runTool('submit_for_review', args.id, () => service.agentSubmitForReview(args)),
  );

  server.registerTool(
    'block_task',
    {
      title: 'Заблокировать задачу',
      description:
        'Переводит задачу из in_progress в blocked и записывает вопрос человеку (тип question). Обязательно используй, если не хватает инструмента, данных или нужно решение человека.',
      inputSchema: {
        id: z.number().int().positive().describe('id задачи'),
        question: z.string().min(1).describe('Конкретный вопрос человеку'),
      },
    },
    async (args) => runTool('block_task', args.id, () => service.agentBlockTask(args)),
  );

  server.registerTool(
    'get_tools_overview',
    {
      title: 'Обзор инструментов',
      description:
        'Возвращает снимок инструментов (tools-snapshot.json), пометки человека (tools-config.yaml), возраст снимка и предупреждение, если снимок устарел или невалиден. Трекер не сканирует harness автоматически.',
      inputSchema: {},
    },
    async () => runTool('get_tools_overview', undefined, () => service.agentGetToolsOverview()),
  );

  server.registerTool(
    'validate_tools_snapshot',
    {
      title: 'Проверить снимок инструментов',
      description:
        'Проверяет файл tasks/tools-snapshot.json по схеме и возвращает список ошибок (или valid: true). Вызывай после записи снимка и исправляй ошибки. Невалидный файл не заменяет предыдущий валидный снимок.',
      inputSchema: {},
    },
    async () =>
      runTool('validate_tools_snapshot', undefined, () => service.agentValidateSnapshot()),
  );

  return server;
}

/** Handle one stateless Streamable HTTP MCP request. */
export async function handleMcpRequest(
  request: Request,
  service: TrackerService,
  logger: Logger,
): Promise<Response> {
  const server = createMcpServer(service, logger);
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

export type { JournalType, Priority, Status };
