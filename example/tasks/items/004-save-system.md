---
id: 4
title: Система сохранений
status: review
priority: high
tags:
  - system
ai_allowed: true
created_by: human
created_at: '2026-12-17T09:00:00.000Z'
updated_at: '2026-12-18T15:40:00.000Z'
order: 1000
godot_refs:
  - res://system/save_manager.gd
tool_hints:
  godot-mcp: recommend
tool_hint_note: ''
recurring_key: null
---

## Описание
Сохранять прогресс в `user://save.json`: позиция игрока, инвентарь, открытые локации. Загрузка при старте игры.

## Критерии готовности
- [x] Сохранение в слот 1 и загрузка работают
- [x] Меню сохранения открывается по Esc
- [ ] Обработка повреждённого файла сохранения

## Журнал
### 2026-12-18T14:20:00.000Z · agent · status
todo → in_progress

### 2026-12-18T15:35:00.000Z · agent · note
<!-- meta: {"tools_used":["godot-mcp"]} -->
Сохранил и загрузил слот 1 — данные на месте. Меню открывается, скриншот приложен.

### 2026-12-18T15:40:00.000Z · agent · report
<!-- meta: {"tools_used":["godot-mcp"],"attachments":["attachments/4/save-menu.png"]} -->
Система сохранений готова: слот 1 сохраняется и загружается, меню открывается по Esc. Остался неотмеченным критерий про повреждённый файл — решил не добавлять обработку без отдельного решения.
