---
id: 5
title: Диалоговый интерфейс NPC
status: blocked
priority: normal
tags:
  - ui
  - narrative
ai_allowed: true
created_by: human
created_at: '2026-12-17T12:00:00.000Z'
updated_at: '2026-12-18T13:10:00.000Z'
order: 1000
godot_refs:
  - res://ui/dialogue_box.tscn
tool_hints:
  godot-mcp: recommend
tool_hint_note: Обязательно проверь вёрстку в 1280x720 и 1920x1080.
recurring_key: null
---

## Описание
Окно диалога с NPC: имя говорящего, текст с эффектом печати, варианты ответа кнопками.

## Критерии готовности
- [x] Окно появляется при взаимодействии с NPC
- [ ] Варианты ответа кликабельны и ведут к следующей реплике

## Журнал
### 2026-12-18T12:00:00.000Z · human · comment
Сделай без анимации печати в первой версии, только базовое окно.

### 2026-12-18T12:05:00.000Z · agent · status
todo → in_progress

### 2026-12-18T13:05:00.000Z · agent · note
<!-- meta: {"tools_used":["godot-mcp"]} -->
Базовое окно и реплики готовы, приложил скриншот.

### 2026-12-18T13:10:00.000Z · agent · question
<!-- meta: {"tools_used":["godot-mcp"],"attachments":["attachments/5/dialogue-ui.png"]} -->
Варианты ответа должны быть кнопками или списком с выбором стрелками? От этого зависит вёрстка.
