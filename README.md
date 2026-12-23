# Task Tracker — локальный канбан для человека и ИИ-агента

Локальный сервис для соло-разработки (например, игры на Godot): веб-канбан для человека и MCP-интерфейс для агента **DeepSeek Harness** поверх общего хранилища задач. Человек создаёт и описывает задачи, говорит агенту «начинай», агент сам берёт подходящую задачу, работает, отчитывается и может предлагать новые. Правила (переходы статусов, права агента, видимость задач, лимит параллельной работы) обеспечивает сервер, а не промпт.

Источник правды — markdown-файлы с frontmatter в папке `tasks/` проекта игры. Базы данных нет: всё версионируется в git и читается любым редактором.

> Спецификация: [ТЗ локальный трекер задач для работы с ИИ-агентом.md](ТЗ%20локальный%20трекер%20задач%20для%20работы%20с%20ИИ-агентом.md).
> Дополнение к ТЗ: трекер можно открывать прямо в DeepSeek Harness — см. раздел [«DeepSeek Harness»](#deepseek-harness).

![Доска Task Tracker](docs/screenshots/board.png)

| Карточка задачи                                   |
| ------------------------------------------------- |
| ![Окно карточки](docs/screenshots/task-modal.png) |

## Возможности

- **Один процесс, один порт** (`127.0.0.1:4317` по умолчанию): веб-интерфейс, HTTP API, SSE и MCP (streamable HTTP) в одном Node-процессе.
- **Workspace**: задачи делятся по workspace (проектам); при открытии — страница выбора workspace с историей недавних, по умолчанию открывается предыдущий workspace (если он есть). Workspace можно добавить из интерфейса по пути к папке или одним кликом из списка workspace DeepSeek Harness. У каждого workspace свои `tasks/` и SSE.
- **Канбан**: колонки Inbox → Todo → In Progress → Review → Blocked → Done, drag-and-drop с сохранением `order`, быстрое добавление, фильтры по тегам и доступу ИИ, поиск, панель «Сейчас в работе» с живой лентой журнала, бейджи Review/Blocked, выделение карточек и массовое переключение флага «Может выполнять ИИ».
- **Окно карточки**: редактирование заголовка, markdown-описания с предпросмотром (в описании же — постановка задачи и подсказки по инструментам и скилам), приоритета, тегов, `godot_refs`, критериев, переключатель `ai_allowed`, журнал (человек может удалить свой комментарий/возврат/ответ), вложения с галереей и лайтбоксом, действия Review («Принять» / «Вернуть с комментарием») и Blocked («Ответить и вернуть в Todo»).
- **MCP-инструменты** (12 штук): `list_workspaces`, `claim_next_task`, `claim_task`, `list_tasks`, `get_task`, `create_task`, `add_note`, `add_criterion`, `check_criterion`, `attach`, `submit_for_review`, `block_task`. Все инструменты принимают необязательный параметр `workspace`; без него используется активный workspace, выбранный человеком в интерфейсе.
- **Скрытые задачи**: задачи с `ai_allowed = false` полностью невидимы агенту (тот же ответ «задача не найдена», что и для несуществующего id). Опционально файлы таких задач автоматически переносятся в `tasks/items-private/`.
- **Реальное время**: SSE-события `task.created|updated|deleted`; ручные правки файлов подхватываются chokidar.
- **Надёжность**: один мьютекс на запись, атомарная запись через временный файл, защита от дублей id после git merge, невалидные файлы показываются в UI с ошибкой, но не выдаются агенту и не перезаписываются.
- **Безопасность**: прослушивание только loopback, опциональный Bearer-токен для `/mcp`, санитайзинг markdown (DOMPurify), защита `attach` от выхода за пределы проекта и симлинков.
- **Только ручное создание задач**: карточки создаёт человек в интерфейсе или агент через `create_task`; трекер сам ничего не генерирует (нет планировщика и повторяющихся шаблонов). Все подсказки по MCP-инструментам и скилам пишутся прямо в описании задачи — отдельного реестра подсказок нет.
- **Темы**: светлая/тёмная в веб-интерфейсе; встроенная страница DeepSeek Harness наследует тему хоста.

## Быстрый старт

Требуется Node.js 20+ (проверено на Node 26).

```bash
npm install
npm start
```

`npm start` собирает `shared`, `server`, `web` и DSH-бандл, затем запускает сервер на `http://127.0.0.1:4317`. По умолчанию `tracker.config.json` указывает `PROJECT_DIR: "./example"` — демонстрационный проект с примерами задач. Откройте `http://127.0.0.1:4317` в браузере.

Если настроен один workspace, он открывается сразу (как раньше). Если workspace несколько, при первом запуске показывается страница выбора workspace, а дальше по умолчанию открывается предыдущий workspace; вернуться к выбору можно кнопкой с именем workspace в шапке доски. Подробнее — раздел [«Workspace»](#workspace).

Чтобы подключить свой проект игры, укажите путь в `tracker.config.json`:

```json
{
  "PROJECT_DIR": "/path/to/godot-game",
  "HOST": "127.0.0.1",
  "PORT": 4317,
  "SIMILARITY_THRESHOLD": 0.6,
  "ITEMS_PRIVATE_MODE": false,
  "MAX_ATTACHMENT_MB": 10,
  "LOG_LEVEL": "info"
}
```

Несколько workspace задаются в том же файле массивом `WORKSPACES` (если он не указан, используется один workspace из `PROJECT_DIR`/`TASKS_DIR` с id `default`):

```json
{
  "WORKSPACES": [
    { "id": "example", "name": "Example game", "projectDir": "./example" },
    { "projectDir": "/path/to/godot-game", "name": "Godot Game" },
    {
      "id": "notes",
      "name": "Заметки",
      "projectDir": "/home/me/notes",
      "tasksDir": "/home/me/notes/tasks",
      "itemsPrivateMode": true
    }
  ],
  "DEFAULT_WORKSPACE": "example"
}
```

Относительные пути в `tracker.config.json` считаются от папки файла. Переменные окружения (`WORKSPACES` (JSON-массив), `WORKSPACES_FILE`, `DEFAULT_WORKSPACE`, `STATE_FILE`, `DSH_WORKSPACES_FILE`, а также `PROJECT_DIR`, `TASKS_DIR`, `HOST`, `PORT`, `AGENT_TOKEN`, `SIMILARITY_THRESHOLD`, `ITEMS_PRIVATE_MODE`, `MAX_ATTACHMENT_MB`, `ALLOWED_ORIGINS`, `LOG_LEVEL`, `WEB_DIST_DIR`, `TRACKER_CONFIG`) перекрывают файл.

- `TASKS_DIR` по умолчанию `<PROJECT_DIR>/tasks`; может лежать вне рабочей зоны агента (тогда доступ к задачам только через MCP).
- `ITEMS_PRIVATE_MODE=true` включает отдельную папку `items/…` → `items-private/`: при снятии флага `ai_allowed` файл автоматически переносится туда (и возвращается обратно при включении флага). Может быть переопределён для отдельного workspace в `WORKSPACES[].itemsPrivateMode`.
- `DEFAULT_WORKSPACE` — id workspace по умолчанию (первый из `WORKSPACES`, если не указан).
- `STATE_FILE` — файл состояния (активный workspace, история открытий, workspace, добавленные из UI). По умолчанию `<папка tracker.config.json>/.task-tracker-state.json` (в git не коммитится).
- `DSH_WORKSPACES_FILE` — файл хранилища workspace DeepSeek Harness (по умолчанию `~/.dsh/storages/workspace.json`), из которого страница выбора workspace показывает подсказки «Из DeepSeek Harness». Читается только для подсказок, ничего не импортируется автоматически.
- `AGENT_TOKEN` — если задан, `/mcp` требует `Authorization: Bearer <токен>`; HTTP API и веб-интерфейс токеном не защищаются (это локальный human-доступ).
- `ALLOWED_ORIGINS` — дополнительные origin через запятую для CORS. Всегда разрешены loopback-origin'ы (`http://127.0.0.1:*`, `http://localhost:*`, `[::1]`) и origin Desktop-версии DeepSeek Harness `dsh-app://app` (Electron-окно DSH грузится с кастомной схемы `dsh-app`, а не с http-адреса).

## Workspace

Задачи делятся по workspace — это отдельные проекты (папки), у каждого свой `tasks/`:

```
<projectDir workspace>/tasks/
  items/ … items-private/ … attachments/
```

**Страница выбора workspace** — первая страница трекера (и в браузере, и внутри DeepSeek Harness):

- **Недавние workspace** — история открытий (хранится на сервере в `STATE_FILE`, общая для браузера и DSH), с временем последнего открытия и счётчиками задач по статусам.
- **Остальные workspace** (или «Все workspace») — все доступные workspace: имя, id, путь, счётчики Todo / В работе / Review / Blocked / ошибок.
- **Добавить workspace** — ввести путь к папке проекта (и необязательное имя): трекер создаст/подключит `<папка>/tasks` и запомнит workspace. Рядом — подсказки **«Из DeepSeek Harness»**: список workspace из DSH, которые ещё не добавлены; клик добавляет и открывает нужный. Добавленные из UI workspace можно убрать из списка (файлы на диске не удаляются); workspace из `tracker.config.json` защищены от удаления из UI.
- **«Открывать последний workspace сразу при запуске»** (включено по умолчанию) — если в истории есть предыдущий workspace, трекер открывает его доску сразу, минуя страницу выбора. Если выключить, при каждом запуске показывается страница выбора. Если workspace всего один, он открывается сразу в любом случае.

В шапке доски есть кнопка с именем workspace — возврат к странице выбора. При открытии workspace он становится **активным**: именно с ним работают MCP-инструменты, если агент не передал параметр `workspace` явно. Кнопка «Копировать команду для агента» копирует `Начинай (workspace: <id>)` или `Начинай (workspace: <id>, тег: <tag>)` — агент передаёт workspace в вызовы инструментов.

С точки зрения сервера каждый workspace — независимый трекер: свой `TaskStore` (мьютекс, watcher, дубли id), вложения и поток событий. Общими остаются настройки сервера (порт, токен, порог схожести, лимит вложений, CORS) и `STATE_FILE`.

Добавить/убрать workspace можно и через API: `POST /api/workspaces { projectDir, name? }`, `DELETE /api/workspaces/:id`; переключить активный — `POST /api/workspaces/:id/open` или `PUT /api/active-workspace { workspace }`. Подсказки из DSH — `GET /api/dsh/workspaces`.

## Скрипты

| Команда                           | Что делает                                                                                          |
| --------------------------------- | --------------------------------------------------------------------------------------------------- |
| `npm run build`                   | Собирает `shared`, `server`, `web` и `dsh/task-tracker/client.js`                                   |
| `npm start`                       | Сборка + запуск сервера (`node server/dist/index.js`)                                               |
| `npm run dev`                     | Режим разработки: сервер (`tsx watch`) + Vite dev-server с прокси `/api`, `/events`, `/mcp` на 4317 |
| `npm test`                        | Vitest: ядро, хранилище, workspace, HTTP API, реальный MCP-клиент, UI-сценарии (99 тестов)          |
| `npm run typecheck`               | `tsc --noEmit` для `shared`, `server`, `web`                                                        |
| `npm run lint`                    | ESLint (flat config, TypeScript + react-hooks)                                                      |
| `npm run format` / `format:check` | Prettier                                                                                            |
| `npm run build:dsh`               | Только пересборка клиентской части DSH-бандла                                                       |

## Структура

```
server/            # ядро, хранилище, workspace-менеджер, MCP, HTTP API, SSE
  src/core/        # схемы/парсинг markdown, state machine, права, видимость, похожесть
  src/storage/     # TaskStore (мьютекс, watcher, атомарная запись), вложения
  src/api/         # Hono-роуты /api, /events, /mcp
  test/            # vitest: ядро, права, хранилище, HTTP+MCP, workspace, autostart
web/               # Vite + React: доска, карточка, общий UI для DSH
shared/            # zod-схемы, типы, общие хелперы
dsh/task-tracker/  # бандл DeepSeek Harness: MCP-подключение + встроенная страница трекера
scripts/           # сборка DSH-клиента (esbuild)
example/           # демонстрационный проект игры: tasks/, AGENTS.md
templates/         # шаблон AGENTS.md для проекта игры
tracker.config.json
```

Данные проекта:

```
<project>/tasks/
  items/                  # по одному .md на задачу: 042-enemy-patrol.md
  items-private/          # задачи с ai_allowed=false (при ITEMS_PRIVATE_MODE=true)
  attachments/<id>/       # скриншоты и файлы
```

## DeepSeek Harness

Трекер поддерживает открытие прямо в DeepSeek Harness (Desktop/Electron и Web) двумя способами.

### 1. Бандл `dsh/task-tracker` (рекомендуется)

Готовый локальный бандл в репозитории:

- **MCP-подключение** `tasktracker` → `http://127.0.0.1:4317/mcp` (streamable HTTP, `toolLoading: on-demand`, автопереподключение). В сессии агента появляются инструменты `mcp__tasktracker__*` (при on-demand — через `mcp__tasktracker__load_tools`).
- **Встроенная страница «Трекер задач»** в левой панели DSH: тот же React-канбан (колонки, drag-and-drop, карточка, журнал, вложения), отрисованный нативно в слоте `main` и наследующий тему хоста (`--dsw-alias-*`).
- **Страница «Трекер задач»** начинается с выбора workspace (недавние + все + добавление, включая подсказки «Из DeepSeek Harness») и по умолчанию открывает предыдущий workspace; в шапке доски — переключатель workspace.
- **Автозапуск и остановка сервера**: Host-часть бандла при старте DeepSeek Harness проверяет `health` трекера; если сервер не запущен — выполняет `npm start` в корне трекера (сборка + запуск, лог пишется во временный файл ОС) и ждёт готовности, после чего подключаются MCP и страница. При выходе из DSH или выключении плагина запущенный им процесс останавливается. Если сервер уже был запущен до этого (например, вручную в терминале), бандл его не перезапускает и не выключает. Отключается через `config.autoStart: false` в строке `task-tracker` (`cordis.patch.yml`); URL берётся из `config.url` или из `HOST`/`PORT` в `tracker.config.json`.
- **Кнопка «Открыть во вкладке браузера»**: открывает standalone-версию в штатной вкладке Browser правой панели DSH (в Desktop это Electron `<webview>`, в Web — iframe). Трекер отдаёт страницу без запрета фреймов (CSP `frame-ancestors` разрешает только loopback) и с CORS для loopback-origin'ов и `dsh-app://app`.
- **Кнопка «Отдать агенту» в окне карточки**: доступна для задач в `todo` с `ai_allowed = true`, когда в workspace нет другой задачи в работе. Открывает диалог с настраиваемым шаблоном промпта (плейсхолдеры `{{workspace}}`, `{{workspaceName}}`, `{{taskId}}`, `{{title}}`), предпросмотром и необязательным id пресета агента (`standard`, `chat`, `ptc`, `minimal`, `cordis` или свой). По кнопке «Открыть сессию» находим (или при необходимости создаём) DSH workspace по папке `projectDir` трекера, вызываем `ctx.uiWorkspace.startSession(workspaceId, { prompt, whenDraftExists: 'replace', agentPreset? })` — DSH переключается на новую сессию в нужном workspace с промптом в поле ввода (промпт можно отредактировать и отправить вручную, токены до отправки не тратятся). Агент берёт именно эту задачу через `claim_task`. Шаблон и пресет запоминаются в `localStorage` страницы DSH; в обычном браузере кнопки нет (там остаётся «Копировать команду для агента»).
- **Кнопка «Отдать все из Todo (N)» в панели фильтров (DSH)**: одна сессия DeepSeek Harness получает редактируемый промпт со списком всех доступных ИИ задач из Todo (в порядке `claim_next_task`: приоритет → `order` → `id`). Агент берёт их по очереди через `claim_task`, после каждой вызывает `submit_for_review`; если задача возвращена на доработку — агент добавляет новые требования из `feedback` в критерии через `add_criterion`; если задача требует решения человека — `block_task` и переход к следующей; скрытые (`ai_allowed = false`) задачи не входят. Кнопка неактивна, если в Todo нет доступных ИИ задач или в workspace уже есть задача в работе. Шаблон (плейсхолдеры `{{workspace}}`, `{{workspaceName}}`, `{{count}}`, `{{tasks}}`), предпросмотр и пресет агента — в диалоге; в обычном браузере кнопки нет.

Установка: **Plugins → Add plugin** → выбрать папку `dsh/task-tracker` этого репозитория и включить бандл. Подробности — в [dsh/task-tracker/README.md](dsh/task-tracker/README.md) и [docs/DETAIL.md](dsh/task-tracker/docs/DETAIL.md). Бандл объявляет `engines.dsh: ^0.3.0-rc.2` (проверено на DSH 0.3.0-rc.2).

Если сервер трекера не запущен, страница покажет экран подключения, где можно указать другой адрес; MCP-клиент не блокирует активацию бандла и переподключается в фоне (`failOnStartupError: false`). Если включён `AGENT_TOKEN`, добавьте `headers: { Authorization: "Bearer <токен>" }` в строку `task-tracker-mcp` (`cordis.patch.yml`).

### 2. Вручную

- **MCP**: настройте MCP-сервер с транспортом streamable HTTP на `http://127.0.0.1:4317/mcp` (при необходимости с Bearer-заголовком).
- **Открыть UI в DSH**: правая панель → **Browser** → `http://127.0.0.1:4317` (в Desktop Browser включён по умолчанию; в Web-профиле соответствующую строку `ui-sidebar-browser` нужно включить в патче профиля). Либо просто откройте `http://127.0.0.1:4317` в системном браузере.

### Инструкции агенту

Положите [templates/AGENTS.md](templates/AGENTS.md) в корень проекта игры. Файл описывает рабочий процесс: «начинай» → `claim_next_task` (или `claim_task`, если в команде указан номер задачи — так делает и кнопка «Отдать агенту»), фиксация хода через `add_note`, следование подсказкам по инструментам и скилам из описания задачи, обязательный `block_task` при нехватке данных/инструмента/доступа или необходимости решения человека (открытые вопросы, `needs-decision`, продуктовый/дизайнерский/балансовый выбор) без «допущений» и вопросов только в чате, `add_criterion` для новых требований из `feedback` при возврате на доработку (очень желательная практика) и изменившихся по ходу работы требований, `submit_for_review` с вложением, `create_task` для побочных находок. Трекер сам задачи не генерирует: только человек или агент. Копия лежит в [example/AGENTS.md](example/AGENTS.md).

Для разовой **генерации бэклога** (наполнение трекера задачами по проекту) агенту предназначена отдельная инструкция — [docs/AGENT_BACKLOG_GENERATION.md](docs/AGENT_BACKLOG_GENERATION.md): что изучить в проекте, как формулировать заголовки, описания, критерии, `godot_refs`, приоритеты и теги, лимиты на проход, обработка дублей и формат итогового отчёта. В конце документа — готовый промпт для запуска.

Важно: если у агента есть файловые инструменты с доступом к `tasks/`, он технически может прочитать закрытые файлы напрямую. Это решается конфигурацией, а не кодом трекера: вынесите `TASKS_DIR` за рабочую зону агента, включите `ITEMS_PRIVATE_MODE` и добавьте `tasks/items-private/` в deny-list harness; правило в `AGENTS.md` — поддерживающая мера.

## MCP-инструменты

Все инструменты (кроме `list_workspaces`) принимают необязательный параметр `workspace` — id (или имя) workspace из `list_workspaces`. Без него используется активный workspace, выбранный человеком в интерфейсе. `list_workspaces` возвращает список workspace с путями, активным, счётчиками задач и историей недавних.

| Инструмент          | Параметры                                                                           | Поведение                                                                                                                                                                                                                                                                                                |
| ------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_workspaces`   | —                                                                                   | Workspace: id, имя, путь проекта, активный, счётчики задач, время последнего открытия, история недавних                                                                                                                                                                                                  |
| `claim_next_task`   | `workspace?`, `tag?`                                                                | Берёт следующую задачу из `todo` (приоритет → `order` → `id`), переводит в `in_progress`, возвращает полный контекст, блок `feedback`/`answer` и `reminder` с правилом про `block_task`. Если задач нет или уже есть задача в работе — сообщение                                                         |
| `claim_task`        | `workspace?`, `id`                                                                  | Берёт конкретную задачу из `todo` по id (только `ai_allowed=true`) с тем же полным контекстом и `reminder`, что `claim_next_task`; соблюдает правило «одна задача в `in_progress`», иначе возвращает понятное сообщение (`already_in_progress` / `not_todo`)                                             |
| `list_tasks`        | `status?`, `tag?`, `limit?`                                                         | Краткий список видимых задач                                                                                                                                                                                                                                                                             |
| `get_task`          | `id`                                                                                | Полная карточка; для скрытой/несуществующей — одинаковая ошибка «не найдена»                                                                                                                                                                                                                             |
| `create_task`       | `title`, `description?`, `priority?`, `tags?`, `criteria?`, `godot_refs?`, `force?` | Всегда в `inbox`, `created_by=agent`, `ai_allowed=true`; проверка похожих заголовков (порог `SIMILARITY_THRESHOLD`), при совпадении отказ со списком похожих; `force: true` создаёт                                                                                                                      |
| `add_note`          | `id`, `text`, `tools_used?[]`                                                       | Запись `note` в журнал; доступно в `todo`, `in_progress`, `review`                                                                                                                                                                                                                                       |
| `check_criterion`   | `id`, `index`, `checked?`                                                           | Отметка критерия (с 1); только `in_progress`                                                                                                                                                                                                                                                             |
| `add_criterion`     | `id`, `text`                                                                        | Добавляет неотмеченный критерий готовности в задачу в `in_progress`; повтор с тем же текстом идемпотентен (`added: false`). При возврате задачи на доработку агент обязан переносить новые требования из `feedback` в критерии (очень желательная практика)                                              |
| `attach`            | `id`, `path`, `caption?`                                                            | Копирует файл из `PROJECT_DIR` в `attachments/<id>/`; файлы из `tasks/` запрещены; доступно в `todo`, `in_progress`, `review`                                                                                                                                                                            |
| `submit_for_review` | `id`, `summary`, `attachment_paths?[]`                                              | `in_progress` → `review`, запись `report`; перед вызовом не должно оставаться открытых вопросов (иначе `block_task` — из `review` агент уже не может заблокировать); невыполненные критерии дают предупреждение, но не блокируют                                                                         |
| `block_task`        | `id`, `question`                                                                    | `in_progress` → `blocked`, запись `question`; обязателен при нехватке данных/инструмента/доступа или решении человека (открытые вопросы, `needs-decision`, продуктовый/дизайнерский/балансовый выбор): не выбирать самому, не делать допущений, не спрашивать только в чате и не оставлять `in_progress` |

Все ответы содержат только задачи с `ai_allowed = true`. Агент не может переводить в `done`, удалять задачи, менять `ai_allowed`, брать вторую задачу при наличии `in_progress`. Подсказки по инструментам и скилам агент читает прямо в описании задачи — отдельных полей и реестра нет; трекер не создаёт задачи автоматически. Ответ `claim_next_task`/`claim_task` дополнительно содержит поле `reminder`: правило вызывать `block_task` при нехватке данных/инструмента/доступа или необходимости решения человека (для задач с тегом `needs-decision` — с отдельным напоминанием), чтобы агент не выбирал вариант сам и не оставлял задачу в `in_progress`. Для возвращённых на доработку задач (есть `feedback`) в `reminder` добавляется указание через `add_criterion` перенести новые требования из комментария возврата в критерии готовности — очень желательная практика.

## HTTP API

REST под `/api` (актор `human`), SSE `/events`, MCP `/mcp`. Данные workspace доступны по путям `/api/workspaces/:wsId/...` (маршруты задач и SSE продублированы под этим префиксом); старые пути `/api/tasks` и `/events` работают с активным workspace.

- `GET /api/health`
- `GET /api/workspaces` → `{ workspaces, active, default, lastWorkspace, recent }`
- `POST /api/workspaces` `{ projectDir, name? }` — добавить workspace (идемпотентно по папке)
- `POST /api/workspaces/:id/open`, `PUT /api/active-workspace` `{ workspace }` — сделать workspace активным и записать в историю
- `DELETE /api/workspaces/:id` — убрать workspace, добавленный из UI (файлы сохраняются)
- `GET /api/dsh/workspaces` — подсказки из хранилища workspace DeepSeek Harness
- `POST /api/maintenance/cleanup-legacy-journal` — во всех workspace удаляет из журналов задач устаревшие `status`-записи ручных переносов (не должны были бы появляться в текущей версии; сохраняются записи агента и `review → done` от принятия), не меняет `updated_at`; возвращает `{ removed, tasksChanged, workspaces }`
- `GET /api/workspaces/:wsId/tasks?status=&tag=&ai_allowed=&search=&limit=` → `{ tasks, invalid }` (и остальные маршруты задач/SSE — см. ниже)
- `GET /api/tasks?status=&tag=&ai_allowed=&search=&limit=` → `{ tasks, invalid }`
- `POST /api/tasks`, `GET/PATCH/DELETE /api/tasks/:id`
- `POST /api/tasks/:id/move` `{ status, order? }` — свободное перемещение человеком
- `POST /api/tasks/:id/journal` `{ type: comment|feedback|answer, text }`
- `DELETE /api/tasks/:id/journal/:index` (1-based номер записи) — удалить **свою** запись журнала человека (`comment`, `feedback`, `answer`); записи агента и служебные `status` удалить нельзя (403)
- `POST /api/tasks/:id/accept` (только из `review`), `POST /api/tasks/:id/return` `{ comment }` (только из `review`), `POST /api/tasks/:id/answer` `{ answer }` (только из `blocked`)
- `POST /api/tasks/bulk-ai-allowed` `{ ids, ai_allowed }`
- `POST /api/tasks/:id/attachments` (multipart, поле `file`, опционально `caption`), `GET /api/tasks/:id/attachments/:name`
- `GET /events` — SSE: `task.created`, `task.updated`, `task.deleted`, `ready`

Ошибки: `{ "error": { "code", "message", "details?" } }` с HTTP-статусом.

## Формат задачи

```markdown
---
id: 42
title: Патрулирование врагов
status: todo # inbox | todo | in_progress | review | blocked | done
priority: high # critical | high | normal | low
tags: [gameplay]
ai_allowed: true
created_by: human # human | agent
created_at: 2026-12-18T10:00:00Z
updated_at: 2026-12-18T10:00:00Z
order: 1000
godot_refs: [res://enemies/patrol.gd]
---

## Описание

Свободный markdown: контекст, что сделать, рекомендации по инструментам и скилам, как проверить.

## Критерии готовности

- [ ] Враг ходит между двумя точками
- [x] Разворачивается у края платформы

## Журнал

### 2026-12-18T14:03:00Z · agent · note

<!-- meta: {"tools_used":["godot-mcp"]} -->

Текст записи.
```

- Имя файла `NNN-slug.md` (slug транслитерируется) — не источник правды, id берётся из frontmatter. При смене заголовка имя файла не меняется.
- Журнал append-only для агента; типы: `note`, `comment`, `feedback`, `question`, `answer`, `report`, `status`. Исключение для человека: свои записи `comment`/`feedback`/`answer` можно удалить в карточке (кнопка у записи, `DELETE /api/tasks/:id/journal/:index`), записи агента и `status` удалить нельзя. Метаданные `tools_used`/`attachments` хранятся в HTML-комментарии `<!-- meta: {...} -->` сразу после заголовка записи.
- Ручные перемещения человека по доске и через селект статуса меняют `status`/`order`, но **не добавляют запись в журнал** (в том числе серии перемещений туда-обратно): журнал хранит только смысловые события, а не историю drag-and-drop.
- `## Описание` может содержать собственные markdown-заголовки; разделы `## Критерии готовности` и `## Журнал` обязательны по смыслу (пустые допустимы).
- Невалидный frontmatter/структура → файл попадает в `invalid` (UI показывает ошибку), агенту не выдаётся, сервером не перезаписывается. Старые служебные поля (`tool_hints`, `tool_hint_note`, `recurring_key`) игнорируются при чтении и не пишутся при следующем сохранении.
- Дубли id (например, после git merge) → все конфликтующие файлы помечаются ошибкой и не обслуживаются, пока id не исправят вручную.

## Подсказки по инструментам и генерация задач

- Все подсказки по MCP-инструментам и скилам даются **непосредственно в постановке задачи** — в markdown-описании (`## Описание`) её пишет человек или агент при создании/редактировании. Отдельного реестра инструментов, слоёв подсказок, `tools-config.yaml` и `tools-snapshot.json` нет.
- Трекер **не генерирует задачи автоматически**: нет планировщика, `recurring.yaml` и встроенных шаблонов. Карточки появляются только по действию человека (UI/HTTP API) или агента (`create_task`, всегда в Inbox с проверкой похожих заголовков).
- `claim_next_task` / `claim_task` возвращают описание задачи целиком; агент следует рекомендациям из него, при нехватке инструмента или данных вызывает `block_task`. При возврате задачи на доработку (`feedback`) агент добавляет новые требования из комментария в критерии через `add_criterion` (очень желательная практика), а отмечает критерии через `check_criterion`.

## Решения по параметрам из раздела 18 ТЗ

- Порт по умолчанию — **4317**.
- Порог схожести заголовков `SIMILARITY_THRESHOLD` — **0.6**: нормализация (регистр, `ё`→`е`, пунктуация), токены без стоп-слов, лёгкий стемминг русских/английских окончаний, коэффициент Sørensen–Dice по множествам токенов.
- Режим `items-private/` — **выключен по умолчанию**, включается `ITEMS_PRIVATE_MODE: true`. Файлы `ai_allowed = false` всегда недоступны агенту независимо от режима; режим лишь выносит их в отдельную папку (и возвращает обратно при отключении флага/режима).
- Фреймворк — **Hono** + `@hono/node-server`, интерфейс — **React + Vite + dnd-kit**, `marked` + `DOMPurify`, SSE без дополнительных библиотек. MCP — `@modelcontextprotocol/sdk`, потоковый HTTP-транспорт в stateless-режиме (JSON-ответы, свежий MCP-сервер на запрос).
- Дополнительно (сверх ТЗ): **workspace** (несколько проектов в одном сервере, страница выбора с историей и автооткрытием последнего, параметр `workspace` в MCP, `list_workspaces`, подсказки из DSH), **«Отдать агенту»** в DSH-странице трекера (новая сессия в workspace с задачей, `claim_task`, настройка шаблона промпта и пресета агента), `MAX_ATTACHMENT_MB`, `ALLOWED_ORIGINS`, `TRACKER_CONFIG`, `WEB_DIST_DIR`, `STATE_FILE`.

## Ограничения версии 1

Зависимости между задачами, многопользовательский режим и авторизация, облачное хранение, автоматические git-ветка/коммит на задачу, запуск агента из UI, режим «пакет задач» по тегу, автоматическая генерация задач и снимок инструментов. MCP-инструменты работают в stateless-режиме (GET/DELETE-сессии не поддерживаются; для DSH и обычных клиентов это не требуется).

## Проверка

```bash
npm test          # 99 тестов: ядро, права, видимость, парсинг, дубли,
                  # хранилище/watcher, workspace (изоляция, история,
                  # MCP workspace, добавление/удаление, DSH-подсказки), HTTP API, реальный MCP-клиент,
                  # UI-сценарии доски/карточки/выбора workspace в happy-dom, autostart DSH
npm run typecheck
npm run lint
npm run build
```

Приёмочные сценарии из раздела 16 ТЗ покрыты тестами `server/test/core-rules.test.ts`, `storage.test.ts`, `http-mcp.test.ts` (включая подключение настоящего MCP-клиента к `/mcp`, скрытие `ai_allowed=false`, запрет второй задачи в работе, возврат из Review с отдельным блоком `feedback`, Bearer-токен) и `web/test/tracker-ui.test.tsx`, `web/test/workspaces-ui.test.tsx`, а также `server/test/workspaces.test.ts`. Вёрстка дополнительно проверена в headless Chromium на демо-проекте `example/` (светлая и тёмная темы, карточка, лайтбокс, drag-and-drop в пустые колонки).
