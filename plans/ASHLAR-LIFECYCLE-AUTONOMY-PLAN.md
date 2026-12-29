# Ashlar Lifecycle & Component Autonomy — Approved Implementation Specification (v2)

> **Status:** Approved with revisions (GO for Batch 1 → Batch 4)
> **Source Review:** Verified directly against `c:\laragon\www\ln-ashlar` working tree (all 96 JS files across 60 components) and `c:\laragon\www\meridian-operations` coordinators.
> **Validation Consumer:** `c:\laragon\www\meridian-operations` (Phases 1–5 unit + headless Chrome suites)
> **Target Repository:** `c:\laragon\www\ln-ashlar` (`@livenetworks/ashlar`)

---

## 1. Architectural Decision Matrix

Ashlar's core model — **DOM as Observable Control Plane + Central `MutationObserver` Lifecycle + Orthogonal Event-Driven Primitives** — remains sound. The gaps below are concrete lifecycle, boot-ordering, hydration, and teardown bugs exposed by composing 6–7 orthogonal components concurrently in a real application.

| Gap | Approved Decision | Priority | Status |
|---|---|---|---|
| **1. Detached-DOM `destroy()`** | **1B** — Cached `_form` references + single shared form-level validation gate + core `bindFormReset` & `compareDocumentOrder` primitives (no new kernel `AbortController` API) | P0 | **Implemented (simplified refactor)** |
| **2. Boot-hold & FIFO drain order** | **2B** — Defer initial `autosave` restore until boot sweeps finish, preserving synchronous explicit remount | P0 | Root cause corrected |
| **3A. Async `select[data-ashlar-options]`** | Restore guard + timer cancellation + pending `data-ashlar-value` ownership | P0 | Revised (4 mandatory measures) |
| **3B. Validation & `submit`** | **3B-i** — Capture-phase validation gate + finalized per-`SubmitEvent` outcome (also fixes `ajax.js` ordering bug) | P0 | Revised (do not read `invalidFields` mid-dispatch) |
| **3C. `repeater` on `autosave`** | Two-phase restore (`before-restore` → `prepare-restore` → `populateForm`) with sparse/cap guards | P0 | Approved with guards |
| **4. Async `filter` hash** | **4A** — Extend existing `onSubtreeChange` in `filter.js`; reject 4B (`data-ashlar-filter-options` is CSS-only) | P1 | Approved with additions |

---

## 2. Batch 1 (P0) — Detached-DOM Teardown, Form Delegation & Shared Primitives

### 2.1 Verified Root Cause
`_handleChildListMutation` (`components/core/lifecycle.js`) invokes `_destroyItem` asynchronously after a node is detached from the document. Ancestor lookups (`this.dom.form`, `this.dom.parentElement`, `this.dom.closest(...)`) return `null` when the control has lost its connection to the original form.

*(Rejected Option 1A: introducing a kernel `AbortController` API in `lifecycle.js` would require opt-in from every component and still does not clean up timers or DOM artifacts. Rejected: a parallel form-ownership registry or per-component reset timer frameworks.)*

### 2.2 As-Built Implementation (Simplified Refactor)

1. **Shared core primitives (2-Consumer Lifting Rule extended to infrastructure):**
   - `bindFormReset(control, callback) -> { cancel, dispose }` in `components/core/form.js`: listens on `document` in capture phase and resolves owner when each `reset` fires (`control.form` or `closest('form')`), coalesces reset bursts into one macrotask callback, skips cancelled bursts and disconnected controls, supports `cancel()` to drop a pending callback superseded by a newer write, and provides an idempotent `dispose()` that cancels pending timers and removes the document listener. Consumers: `number`, `date`, `slug`, `validate` (call `cancel()`), `editor`, `picklist` (and `options` in Phase 2).
   - `compareDocumentOrder(a, b)` in `components/core/dom.js`: single `compareDocumentPosition` sort comparator (`FOLLOWING` → `-1`, `PRECEDING` → `1`, same node → `0`). Consumers: `validate`, `scrollspy`.

2. **Simplified `components/validate/src/validate.js` (308 lines, down from 425):**
   - Single gate per `<form>` in a module-scoped `WeakMap` (`{ owners, addedNovalidate, submitDetail }`), using three shared module-level listeners (`_onSubmit` in capture phase, `_onReset`, `_onRequestValidate`).
   - Live control set always comes from native `form.elements` (covers `form="id"` controls and excludes controls detached before `MutationObserver` teardown — zero mirror Sets, zero `seen` Set, zero ownership reconciliation sweeps).
   - Single-pass submit sequence: `_onSubmit` sets `gate.submitDetail = detail`, dispatches `ashlar-validate:request-validate` so listeners in any phase may call `set-custom` / `clear-custom` or contribute `invalidFields`, clears `gate.submitDetail`, retains live unique external contributions, calls `_collectInvalid(form, invalidFields)` once, and if invalid calls `e.preventDefault()`, sorts with `compareDocumentOrder`, and focuses the first invalid control.
   - Fixes confirmed Scenarios B (late bubble `set-custom`) and C (late bubble `clear-custom`) without reconciliation layers.
   - Conditional `novalidate` ownership restored when `owners` reaches `0` (only if `validate` added it); author-authored `novalidate` is preserved.

3. **Reset consumers & teardown fixes:**
   - `number`, `date`, `editor`, `slug`, `picklist`, `validate`: migrated to `bindFormReset`, eliminating duplicated reset/timer implementations and making reset cancellation- and ownership-migration-aware.
   - `number` / `slug`: restore native `value` property descriptor on `destroy()`; `number` preserves raw numeric value across `type = 'number'` restoration.
   - `date`: wrapper teardown checks `wrapper.contains(dom)` inside `withoutLifecycle` so directly removed inputs are never reinserted and orphaned wrappers are removed.
   - `editor` / `slug` / `number`: constructor idempotency guards preserved.
   - `scrollspy`: reuses `compareDocumentOrder`.

*(Rejected mechanisms deleted during refactor: `gate.instances` Set, `_reconcileGateOwnership`, `_getConnectedValidatedControls`, `seen` Set, `_ashlarValidatedEls` expando, `collectingCount`, `uniqueConnected`, per-form listener closures, redundant `onInit` subtree `querySelectorAll`, and per-component `_resetTimer` bookkeeping.)*

*(Audit follow-up backlog — unrelated to `.form` leaks but noted for separate cleanup: unguarded deferred operations in `search.js`, `tabs.js`, `scroll.js`, and `dropdown.js`.)*

### 2.3 Batch 1 Acceptance Criteria
- Zero retained `submit`/`reset`/`request-validate` listeners on `<form>` after child removal (`validate`, `number`, `editor`, `date`, `slug`).
- Zero post-destroy timer callbacks mutating detached/destroyed DOM.
- Detached required controls never block submit; `date.destroy()` never re-inserts a removed input; `number.destroy()` restores native `value` descriptor.

---

## 3. Batch 2 (P0) — Boot Drain Order, `autosave` Autonomy, `repeater` Preparation & `ajax` Ordering

### 3.1 Gap 2 (Decision 2B) — Corrected FIFO Boot-Queue Root Cause
`registerComponent` (`components/core/lifecycle.js:601–613`) defers boot via `queueBoot` while `pendingCount() > 0`, and `addedNodes` (`lines 334–355`) does not check `pendingCount()`. However, **Option 2A (skipping `addedNodes` while `pendingCount() > 0`) is rejected** because:
1. `components/include/src/include.js:32–100` takes holds for dynamically added template hosts in the live DOM, which depend on the observer to initialize.
2. When `releaseInit()` (`lifecycle.js:54–64`) drops `_bootHolds` to `0`, it drains `_bootQueue` synchronously in FIFO order. Because `components/index.js:10` registers `include` → `router` → `repeater` → `autosave` → `data-coordinator` → `options` **before** project `<script type="module">` coordinators:
   - `include` resolves routes (holds: 2 → 1 → 0).
   - `router` (`router.js:406–408`) mounts the form into the outlet.
   - `autosave` fires `ashlar-autosave:before-restore` **before** the project shell coordinator's queued boot sweep executes.

**Required Implementation (2B):**
- Track boot-queue drain state minimally in `lifecycle.js` (`releaseInit()` / `isBootDraining`).
- During initial boot (or while `_bootQueue` is draining), `autosave` defers its first `_restore()` until after boot sweeps complete, checking `!_destroyed` and guarding against intervening user edits before restoring.
- **Compatibility Contract:** Explicit post-boot remounts (`window.Ashlar.ashlarAutosave(container)`) and post-boot SPA route mounts **must remain synchronous**, preserving `components/autosave/README.md:114` and `tests/headless/autosave.mjs:184–246`.
- Add integration checks verifying construction-time requests in `list:428`, `chart:74`, `options:32`, and `stat:32` (while `table:513` already defers).

### 3.2 Gap 3A — Async `<select data-ashlar-options>` & `autosave` Timer Safety
Verified in `components/autosave/src/autosave.js:43–74`, `components/core/form.js:51–52,109–112`, and `components/options/src/options.js:37–69`. During restore, synthetic `change` events fire while `<select>` has no `<option>` nodes yet, causing `_save()` to overwrite `localStorage` with `""`. The same synthetic event hazard exists via `components/form/src/form.js:71–81`.

**Four Mandatory Measures:**
1. Wrap `_restore()` in `isRestoring` with `try / finally`, blocking **both** immediate `_save()` and debounced `inputTimer` scheduling.
2. Cancel pending `inputTimer` on `_clear()`, `submit`, `reset`, and `destroy()` so a delayed timer can never resurrect a cleared draft.
3. `options.js` reuses `bindFormReset` and uses the `data-ashlar-value` attribute as the single pending selection state across async `ashlar-options:set-data` hydration, explicit user `change` (including intentionally selecting placeholder `""`), and `form.reset()`.
4. `autosave` preserves unresolved pending `<select data-ashlar-options>` values while awaiting initial `set-data`, without resurrecting values intentionally cleared by the user.

### 3.3 Gap 3B (Decision 3B-i) — Finalized Validation Outcome & `ajax.js` Capture Fix
- **Never use `if (!e.defaultPrevented)` alone:** Both `ajax.js:80–98` and `data-coordinator.js:408–421` also call `e.preventDefault()` on **valid** submits.
- **Never read `invalidFields.length` mid-`request-validate` dispatch:** Dynamically added controls can have listeners registered later, so an earlier listener sees `0` while the final count is `> 0`.
- **Newly discovered `ajax.js` ordering bug (`components/ajax/src/ajax.js:274–278`):** `ajax`'s `onSubtreeChange` can attach a bubble `submit` handler before `lifecycle.js:334–355` initializes newly added `[data-ashlar-validate]` controls, allowing AJAX requests on invalid dynamically added forms.

**Required Implementation:**
1. `validate`'s single form-level `submit` gate runs in **capture phase** on `<form>` (before both `ajax` and `data-coordinator` bubble handlers).
2. In `validate`'s single finalization point (`_onSubmit`, immediately after `_collectInvalid`), record the boolean outcome on that exact `SubmitEvent` via an exported `VALIDATION_OUTCOME = Symbol.for('ashlar.validate.outcome')` constant in `components/core/form.js` (`true` = valid, `false` = blocked; `Symbol.for` works across standalone IIFE bundles with no `window.Ashlar` exposure).
3. `autosave._onSubmit` inspects `e[VALIDATION_OUTCOME]`:
   - `false` (validation **blocked**) → keep draft (and flush any pending debounced save before cancelling the timer).
   - Anything else (`true` or absent) → clear draft and cancel `inputTimer`.
   - *(Note: Option 3B-ii clear-on-confirmed-success remains a possible future opt-in; do not alter the default clear-on-valid-submit contract here.)*

### 3.4 Gap 3C — Two-Phase `repeater` Restore (`ashlar-autosave:prepare-restore`)
Verified in `components/repeater/src/repeater.js:125–144` and `components/repeater/src/repeater-model.js:38–44`.

**Required Implementation:**
1. In `autosave._restore()`, execute a **two-phase restore**:
   - Dispatch cancelable `ashlar-autosave:before-restore` `{ target: form, data }`.
   - **Only if `!before.defaultPrevented`**, dispatch non-cancelable `ashlar-autosave:prepare-restore` `{ target: form, data }` immediately before `populateForm(form, data)`. *(This same phase stays cleanly extensible for `translations.js:128–140`.)*
2. Add a pure helper in `components/repeater/src/repeater-model.js` that extracts target row indices from flat form-draft keys for `prefix` (handling **sparse indices** and `reindex=false`, instead of blindly allocating `maxIndex + 1` empty rows).
3. In `components/repeater/src/repeater.js`, listen to `ashlar-autosave:prepare-restore` on cached `this._form` (cleaned up in `destroy()`), expand rows only when `!this.dom.hasAttribute('data-ashlar-autosave-exclude')` and `this.templateName` is non-empty, enforce a safe finite cap when `max === Infinity` (`repeater-model.js:38–44`), and break immediately if `this.add(...)` returns `null`.

### 3.5 Batch 2 Acceptance Criteria
- Cold & warm reload restore drafts with multiple repeater rows + delayed `options` without losing rows or clobbering `<select>` values.
- Explicit `window.Ashlar.ashlarAutosave(container)` remount remains synchronous (`tests/headless/autosave.mjs` passes unmodified).
- Validation-blocked submit preserves the draft; valid native, `ajax`, and `data-coordinator` submits clear the draft; pending debounce timer cannot resurrect cleared drafts.
- Dynamically inserted forms with `[data-ashlar-validate]` cannot trigger `ajax` submission while invalid.
- Cancelled `before-restore` performs zero DOM expansion inside `repeater`.

---

## 4. Batch 3 (P1) — Async `filter` Hash Preservation (Decision 4A)

Verified in `components/filter/src/filter.js:251–274,394–458,701–730` and `components/core/hash.js:119–134`.

- **Option 4B is explicitly rejected:** `data-ashlar-filter-options` is **CSS-only** in `scripts/sync-schemas.mjs:29–33` (`generated-attributes.js:112`) and `.claude/plans/v3.3.0-filter-active-state-css.md:182–197` (`check-list-nav`). Do not overload it with data-loading semantics.
- **Required Implementation (4A):**
  - Extend the **existing** `onSubtreeChange` in `components/filter/src/filter.js:701–730`.
  - Keep the URL (`hash` / `query`) or `persist` as the authoritative source of an unresolved selection while non-reset option checkboxes have not yet mounted.
  - While unresolved: do **not** emit a premature empty `ashlar-filter:change`, do **not** call `hashSet(this.nsKey, null)`, and do **not** set a false active CSS indicator (`data-ashlar-filter-values`).
  - Handle **incremental option arrival** (first arriving checkbox does not prove the list is complete — only resolve matching options without prematurely discarding unmatched pending values), explicit user reset (`data-ashlar-filter-reset`), and external `hashchange`/`popstate` updates.
  - Keep range filters (`data-ashlar-filter-range`) and CSS active-state indicators regression-free.

---

## 5. Batch 4 (P1) — Verification, Doctrine Precision & Selective Meridian Cleanup

### 5.1 Verification Commands in `c:\laragon\www\ln-ashlar`
1. If `ashlar-autosave:prepare-restore` is added, update component docs and run:
   ```powershell
   npm run sync:schemas
   npm run sync:events
   ```
2. Build & unit tests:
   ```powershell
   npm run build:dist
   npm test
   ```
3. Exact targeted headless suites (note: `number.mjs` and `data-coordinator.mjs` do not exist; the runner silently ignores unknown names):
   ```powershell
   npm run test:headless -- validate localization editor autosave repeater filter table-filter include router ajax coordinator data-coordinator-delivery
   ```

### 5.2 Doctrine Update
- **Done in Phase 1 refactor:** Extended the 2-Consumer Lifting Rule in `DOCTRINE.md` and `docs/architecture/component-coding-standards.md` with *Shared Infrastructure, Minimal Component Responsibility*, and clarified `bindFormReset`-style core disposers in `docs-mcp/doctrine/js-component-model.md`.
- **Remaining for Phase 4:** Refine the absolute statement in `DOCTRINE.md` that lifecycle race conditions are "physically impossible" in Ashlar. Being present in the DOM does not guarantee that every sibling component and project coordinator has already registered its listeners or finished async hydration. Distinguish impossible V-DOM render-phase races from Ashlar's real contracts: boot-queue ordering, async hydration, and post-detachment teardown.

### 5.3 Cross-Repo Verification & Selective Cleanup in `c:\laragon\www\meridian-operations`
1. Rebuild and verify Meridian **before** touching any coordinator:
   ```powershell
   npm run build
   npm test
   npm run test:headless
   ```
2. **Selective cleanup (NOT blanket deletion of all old helpers):**
   - **Safe to remove after Batch 2 & 3 pass:**
     - `orders-coordinator.js`: module-scope `pendingAutosave` window guard, `_applyAutosaveDraft()`, `_restoringSnapshot`, and manual `REPEATER_KEY_RE` expansion loop.
     - `products-coordinator.js`: manual invalid-submit `serializeForm` draft re-save (for native validation errors only).
     - `customers-coordinator.js` / `products-coordinator.js` / `orders-coordinator.js`: cold-boot checkbox selection pre-seeding (`bootCategoryValues`, `bootCustomerValues`, pre-seeding inside `Meridian*Directory`).
   - **MUST KEEP (legitimate application responsibilities):**
     - `orders-coordinator.js:1037–1063` `_preserveNewDraft()`: also protects drafts against **post-validation business rejections** (e.g., programmatic/readiness checks). Keep it scoped strictly to business rejections.
     - `Meridian*Directory` components: still needed to dispatch `directory-ready` lifecycle events so coordinators populate dynamic filter options from `data-store`.
3. Re-run `npm run build && npm test && npm run test:headless` in `meridian-operations` after any cleanup.
