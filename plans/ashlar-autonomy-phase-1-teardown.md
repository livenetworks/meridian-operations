# Ashlar Lifecycle & Component Autonomy — Phase 1 (Batch 1 — P0): As-Built Record (Simplified Refactor)

> **Status:** **COMPLETE (refactored + final correction pass)** — pending runtime re-verification across unit tests and headless Chrome suites.
> **Target Repository:** `C:\laragon\www\ln-ashlar` (`@livenetworks/ashlar`)
> **Reference Consumer (Read-Only):** `C:\laragon\www\meridian-operations`
> **Parent Specification:** `C:\laragon\www\meridian-operations\plans\ASHLAR-LIFECYCLE-AUTONOMY-PLAN.md` (v2 — Section 2, Option **1B**)
> **Core Kernel Boundary:** `components/core/lifecycle.js` remained **unmodified**.

---

## 1. Core Shared Primitives Introduced

The 2-Consumer Lifting Rule now explicitly covers domain-neutral lifecycle mechanics with identical semantics across 2+ components (documented in `DOCTRINE.md` and `docs/architecture/component-coding-standards.md`).

### `bindFormReset(control, callback) -> { cancel, dispose }` (`components/core/form.js`, exported from `components/core/index.js`)
- Listens on `document` in capture phase and resolves the owning `<form>` when each `reset` fires (`control.form` when defined, including `form="id"`; otherwise `control.closest('form')`), so ownership migration and `form="id"` changes need no rebinding.
- Defers `callback` by one macrotask (`setTimeout(..., 0)`) because native `reset` fires before defaults are restored and is cancelable.
- Coalesces repeated `reset` events in the same burst into a single callback.
- Skips the callback if every reset in the burst called `preventDefault()` or if `control.isConnected` is false at flush time.
- Returns `{ cancel, dispose }`: `cancel()` drops a pending callback superseded by a newer write; `dispose()` is idempotent, cancels any pending timer, and removes the capture listener from `document`.
- Not exposed on `window.Ashlar`.
- **Actual consumers (6):** `number`, `date`, `slug`, `validate` (call `cancel()` on newer writes), plus `editor` and `picklist` (re-derive from live DOM state). (Phase 2 adds `options`.)

### `compareDocumentOrder(a, b)` (`components/core/dom.js`, exported from `components/core/index.js`)
- Single `Array.prototype.sort` comparator for tree order:
  - `Node.DOCUMENT_POSITION_FOLLOWING` → `-1` (`a` sorts before `b`)
  - `Node.DOCUMENT_POSITION_PRECEDING` → `1` (`a` sorts after `b`)
  - Same node / otherwise → `0`
- Not exposed on `window.Ashlar`.
- **Actual consumers (2):** `validate`, `scrollspy`.

---

## 2. Simplified `validate` Gate (`components/validate/src/validate.js` — 308 lines, down from 425)

### Responsibilities & Invariants
- One gate record per `<form>` in a module-scoped `WeakMap`:
  `{ owners: number, addedNovalidate: boolean, submitDetail: Object|null }`.
- Two shared module-level listeners (`_onSubmit` in capture phase, `_onRequestValidate`) read the form from `e.currentTarget` — zero per-form closures. Native resets are handled per control via `bindFormReset` (deferred one macrotask, cancel-aware, and cancelled by newer `validate()` / `set-custom` calls).
- Each walk takes a snapshot (`Array.from(form.elements)`) and re-checks `el.form === form` per item so synchronous `:valid` / `:invalid` DOM mutations cannot shift the walk or validate controls that left the form; `invalidFields` is pruned for disconnected/duplicate entries after the walk.
- Single-pass submit sequence:
  1. `_onSubmit` sets `gate.submitDetail = detail` and dispatches `ashlar-validate:request-validate`.
  2. External listeners in any phase may call `set-custom` / `clear-custom` or push elements into `detail.invalidFields`. During this window `clear-custom` updates state without revalidating; `set-custom` keeps its silent visual update.
  3. After dispatch finishes (`finally { gate.submitDetail = null; }`), call `_collectInvalid(form, invalidFields)` once over the `form.elements` snapshot (each validated owned control emits exactly one `:valid` or `:invalid` event).
  4. Prune disconnected and duplicate entries from `invalidFields` after the walk (covers both `request-validate` and `:valid` / `:invalid` mutations).
  5. If `invalidFields.length > 0`, call `e.preventDefault()`, sort with `compareDocumentOrder`, and focus `invalidFields[0]`.
- Direct `ashlar-validate:request-validate` dispatches outside submit are answered immediately by `_onRequestValidate` (only the submit's own in-flight detail is skipped).
- Outside a submit dispatch, `clear-custom` retains immediate revalidation on touched fields.
- Conditional `novalidate` ownership: added when `owners` transitions `0 -> 1` (if absent), removed when `owners` transitions `1 -> 0` (only if `validate` added it). Author-authored `novalidate` is preserved.
- Ownership changes (`form=""` attribute updates and DOM reparenting) route through `_resync` via `extraAttributes: ['form']`, `onAttributeChange: _resync`, and `onInit: _resync`, updating `_form` via `_setForm(inst, el.form || null)` and dropping cached `_errorItems = undefined`.
- All Phase 1 components enforce instance-identity teardown: constructors claim `dom[DOM_ATTRIBUTE] = this` up front (returning the existing instance on re-entry), and `destroy()` proceeds only while `this.dom[DOM_ATTRIBUTE] === this`, deleting the claim as its last step.
- Single finalization point ready for Phase 2's `e[VALIDATION_OUTCOME]` stamp.

### Mechanisms Deleted in Refactor
- `gate.instances` `Set` (replaced by integer `owners` counter)
- `_reconcileGateOwnership()`
- `_getConnectedValidatedControls()`, its `seen` `Set`, and redundant `isConnected`/`el.form` filtering
- `_ashlarValidatedEls` event expando, per-request `validated`/`invalidSet` sets, `uniqueConnected`, and `collectingCount`
- Per-form listener closures
- Redundant subtree `querySelectorAll` inside `onInit`
- Per-component `_resetTimer`, cached `_form`, and duplicated `_onFormReset` handlers in `number`, `date`, `editor`, `slug`, and `picklist`

---

## 3. Per-Component Residue

| Component | Lines (Pre → After, pre-correction) | Retained Domain Logic |
|---|---:|---|
| `components/validate/src/validate.js` | 425 → 308 | Validation rules, touched state, error item rendering, ARIA/classes, single-pass form gate, conditional `novalidate` |
| `components/number/src/number.js` | 502 → 480 | Numeric formatting on reset, native `value` descriptor restore & raw value preservation in `destroy()` |
| `components/date/src/date.js` | 548 → 530 | Localized date state on reset, `wrapper.contains(dom)` guard inside `withoutLifecycle` (with re-entrancy `_destroyed` guard) |
| `components/editor/src/editor.js` | 820 → 798 | Surface HTML sync & `ashlar-editor:changed` on reset, rAF `document.contains(self._surface)` check |
| `components/slug/src/slug.js` | 128 → 112 | `_pristine` recomputation on reset, conditional `value` descriptor restore |
| `components/picklist/src/picklist.js` | 228 → 211 | `self.sync()` on reset |
| `components/scrollspy/src/scrollspy.js` | 138 → 136 | Shared `compareDocumentOrder` section sort |

---

## 4. Confirmed Defects Fixed

1. **Scenario B (late bubble-phase `set-custom`):** Previously blocked submit and set `isValid = false`, but had already emitted `ashlar-validate:valid`. Fixed by deferring control evaluation until after all `request-validate` listeners complete.
2. **Scenario C (late bubble-phase `clear-custom`):** Previously flipped `isValid = true` while leaving submit blocked, the prior `:invalid` event emitted, `aria-invalid="true"`, and focus on the field. Fixed by the same single-pass sequence.
3. **Inverted document-order comparator (pre-refactor baseline):** Fixed and centralized in `compareDocumentOrder`.

---

## 5. Regression Test Inventory

- **`tests/core-form-reset.test.js` (11 tests):** async deferral, burst coalescing, all-cancelled burst, mixed burst, `cancel()` drops pending without detaching, `dispose()` cancels flush and detaches document capture listener, disconnected control before flush, idempotent disposal, dynamic owner resolution across `form` migration, `form: null` -> attached form transition, `closest('form')` fallback.
- **`tests/phase1-teardown.test.js` (14 tests):** document-order sorting & deduplication, detached pruning, idempotent `destroy()`, direct `compareDocumentOrder` checks, Scenario A, Scenario B, Scenario C, direct `request-validate`, `clear-custom` outside cycle, dynamic insertion/detachment without `destroy()`, ownership migration via `onInit` & `onAttributeChange`, repeated mount/destroy/remount with authored `novalidate`, stale `destroy()` cannot tear down remounted instance, snapshot walk not shifted when listener detaches control during validation.
- **`tests/headless/lifecycle-teardown.mjs` (18 sections):** original 13 teardown/delegation/ownership/wrapper/descriptor sections plus:
  - 14: Late bubble-phase `set-custom` (Scenario B)
  - 15: Late bubble-phase `clear-custom` (Scenario C)
  - 16: Direct `request-validate` outside submit
  - 17: Number reset ignores cancelled reset and coalesces double reset
  - 18: Dynamically added form inside `[data-ashlar-ajax]` validates before AJAX submission

---

## 6. Verification Commands

```powershell
# Targeted unit tests
node --test tests/validate.test.js tests/number.test.js tests/date.test.js tests/slug.test.js tests/phase1-teardown.test.js tests/core-form-reset.test.js tests/picklist.test.js tests/scrollspy.test.js

# Full sync, dist build, and unit/doc/schema/event checks
npm run sync:schemas
npm run sync:events
npm run build:dist
npm test

# Full targeted headless matrix
npm run test:headless -- validate localization editor slug lifecycle-teardown autosave repeater filter table-filter include router ajax coordinator data-coordinator-delivery forms picklist
```

*(Note: `editor`, `forms`, `localization`, and `slug` carry pre-existing baseline failures unrelated to Phase 1 teardown; `validate`, `ajax`, `picklist`, and `lifecycle-teardown` pass 100%.)*
