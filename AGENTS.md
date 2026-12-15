# Meridian Operations — Project Rules for AI Agents

> This project is a reference Enterprise demo application built on **`@livenetworks/ashlar`** (a DOM-first frontend library). The full phased plan is located in [`plans/00-MASTER-PLAN.md`](./plans/00-MASTER-PLAN.md).

## 1. Mandatory Phased Discipline
- Work **strictly one phase / one module per session** following the order in `plans/02-data-layer.md` .. `plans/11-final-verification-and-cleanup.md`.
- After completing the agreed phase, verify everything, present a structured report (implemented items, Ashlar components used, consulted MCP docs, executed tests, remaining questions), and **stop**.

## 2. Always Consult `ln-ashlar` MCP Before UI Implementation
- Before creating or modifying HTML markup or coordinators, consult `ln-ashlar` MCP (`get_component`, `get_markup`, `get_attribute`, `get_events`, `get_doctrine`, `version: "next"`).
- Do not invent components, `data-ashlar-*` attributes, events, or prototype methods. Every `data-ashlar-*` attribute must exist in `@livenetworks/ashlar`'s `VALID_ATTRIBUTES`.

## 3. Ashlar DOM-First & Three-Layer Architecture
- **HTML is the application:** UI structures live in `<template data-ashlar-template="...">` + `fill()`, `table`, `list`. Building DOM trees with `createElement` in JS is forbidden.
- **Attribute Control Surface + Hash & Autosave:** Implement URL hash deep-linking for modals (`#modal-id`, `#modal-id:id`), tabs (`#tabs-id:panel`), and search/filter/sort (`data-ashlar-hash`), as well as `data-ashlar-autosave` on forms where appropriate.
- **Minimal Custom Coordinators:** Do not create a custom router, data store, or state framework. Coordinators are added only where genuinely needed, as small event-driven IIFE modules documented with the 5 §9.5 points, with strict Command & Query Separation (`ashlar-data-coordinator:request-*` / `setAttribute` for mutations).
- **Zero Display Text in JS:** Hardcoded UI text in JavaScript is forbidden. All messages/labels live in HTML via `<ul hidden><li ...-dict="...">` (`buildDict`) or use `Intl`.
- **Security & Accessibility:** Public email (`mailto:`) and phone (`tel:`) contacts use `data-ashlar-obfuscator`. Single-item low-risk actions use Two-Element `data-ashlar-confirm`; bulk/high-risk actions (e.g., Demo Reset) use `modal`.
- **Design & SCSS:** Enterprise Edge (`light` / `compact`), zero raw hex colors (`#fff`, `#000` are forbidden), exclusively `@use 'theme/config/mixins' as *;` and Ashlar tokens.
- **Global Ashlar Rules:** Do not use browser subagents for verification; for local verification of the demo server use `tests/` and `puppeteer-core` scripts. Do not modify files in `../ln-ashlar` unless explicitly agreed.
