# Meridian Operations — Project Rules for AI Agents

> Овој проект е референтна Enterprise демо-апликација изградена врз **`@livenetworks/ashlar`** (DOM-first frontend библиотека). Целосниот план по фази се наоѓа во [`plans/00-MASTER-PLAN.md`](./plans/00-MASTER-PLAN.md).

## 1. Задолжителна дисциплина по фази
- Работи **строго една фаза / еден модул по сесија** според редоследот во `plans/02-data-layer.md` .. `plans/11-final-verification-and-cleanup.md`.
- По завршување на договорената фаза, верификувај сè, прикажи структуриран македонски извештај (имплементирано, користени Ashlar компоненти, консултирани MCP документации, извршени тестови, преостанати прашања) и **застани**.

## 2. Секогаш консултирај го `ln-ashlar` MCP пред UI имплементација
- Пред креирање/измена на HTML markup или координатори, консултирај `ln-ashlar` MCP (`get_component`, `get_markup`, `get_attribute`, `get_events`, `get_doctrine`, `version: "next"`).
- Не измислувај компоненти, `data-ashlar-*` атрибути, настани или прототипски методи. Секој `data-ashlar-*` атрибут мора да постои во `@livenetworks/ashlar`'s `VALID_ATTRIBUTES`.

## 3. Ashlar DOM-First & Трислојна архитектура
- **HTML е апликацијата:** UI структурите стојат во `<template data-ashlar-template="...">` + `fill()`, `table`, `list`. Забрането е градење DOM стебла со `createElement` во JS.
- **Контролна површина на атрибути + Hash & Autosave:** Имплементирај URL hash deep-linking за модали (`#modal-id`, `#modal-id:id`), табови (`#tabs-id:panel`), и search/filter/sort (`data-ashlar-hash`), како и `data-ashlar-autosave` на форми каде што има смисла.
- **Минимални Custom Coordinators:** Не создавај сопствен router, data store или state framework. Координатори се додаваат само каде што реално се потребни, како мали event-driven IIFE модули документирани со 5-те §9.5 точки, со строго Command & Query Separation (`ashlar-data-coordinator:request-*` / `setAttribute` за мутации).
- **Zero Display Text in JS:** Забранет е хардкодиран UI текст во JavaScript. Сите пораки/етикети стојат во HTML преку `<ul hidden><li ...-dict="...">` (`buildDict`) или користат `Intl`.
- **Безбедност и пристапност:** Јавните e-mail (`mailto:`) и телефонски (`tel:`) контакти користат `data-ashlar-obfuscator`. Single-item ниско-ризични акции користат Two-Element `data-ashlar-confirm`; масовни/високо-ризични акции (на пр. Demo Reset) користат `modal`.
- **Дизајн и SCSS:** Enterprise Edge (`light` / `compact`), нула raw hex бои (`#fff`, `#000` се забранети), исклучиво `@use 'theme/config/mixins' as *;` и Ashlar токени.
- **Глобални Ashlar правила:** Не користи browser subagent-и за верификација; за локална проверка на демо-серверот користи `tests/` и `puppeteer-core` скрипти. Не менувај фајлови во `../ln-ashlar` освен ако експлицитно не се договори.
