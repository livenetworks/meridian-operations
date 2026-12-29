# Ashlar Lifecycle & Component Autonomy — Phase 3 (Batch 3 — P1): Async `filter` Hash, Query & Persist Preservation

> **Target Repository:** `C:\laragon\www\ln-ashlar` (`@livenetworks/ashlar`)
> **Reference Consumer (Read-Only):** `C:\laragon\www\meridian-operations`
> **Parent Specification:** `C:\laragon\www\meridian-operations\plans\ASHLAR-LIFECYCLE-AUTONOMY-PLAN.md` (v2 — Section 4, Approved Option **4A**)
> **Executor Model Target:** **Helium** — Execute **strictly Phase 3** in this session and **STOP** after the Phase 3 exit gate.
> **Prerequisite:** Phases 1 and 2 completed and passing in `C:\laragon\www\ln-ashlar`.

---

## 1. Mandatory Global Implementation Rules (Enforced in Every Phase)

1. Follow `@livenetworks/ashlar` engineering doctrine, repository conventions, `DOCTRINE.md`, and applicable project instructions. Consult the `ln-ashlar` MCP server (`version: "next"`) whenever verifying component contracts.
2. Keep changes minimal, focused, and idiomatic to Ashlar.
3. Maintain Vanilla JavaScript, IIFE component registration, Two-Tier separation (`filter-model.js` pure logic vs `filter.js` DOM shell), the Attribute Bridge pattern, Command & Query Separation (CQS), and the existing central `MutationObserver` lifecycle.
4. Maintain **zero sibling imports** and **zero direct cross-component mutation calls** (`filter` must NEVER import or query `data-store`).
5. Keep public control state in DOM attributes. Keep transient operational state private in JS memory and bounded to its lifecycle.
6. Use existing `components/core` primitives whenever appropriate.
7. Preserve the **2-Consumer Lifting Rule**: keep filter-specific reconciliation in `filter-model.js` (single consumer).
8. Do not introduce hardcoded UI text, unnecessary configuration attributes, speculative abstractions, or unrelated refactoring.
9. Preserve existing public APIs, event contracts, and synchronous behavior except where explicitly revised by the approved v2 plan.
10. Maintain full compatibility with **both** the master bundle (`dist/ashlar.js`, `dist/ashlar.iife.js`) **and** standalone component IIFE bundle (`components/filter/filter.js`).
11. Inspect `git status` and `git -c core.safecrlf=false diff` on target files **before** editing. Preserve ALL existing `v3.3.0` working-tree changes in `components/filter/src/filter.js` and `components/filter/src/filter-model.js` (range filters + CSS active-state indicator) and all Phase 1–2 changes.
12. Build upon existing local modifications. **Never** overwrite, revert, reset, stash, or discard them.
13. Modify source-of-truth files only (`components/filter/src/filter-model.js`, `components/filter/src/filter.js`, `components/persist/src/persist.js`, `tests/**`). Regenerate built bundles via `node scripts/build.mjs` — **never** hand-edit generated bundles or generated schemas.
14. **Never** modify `data-ashlar-filter-options`. It is deliberately classified as CSS-only in `scripts/sync-schemas.mjs` and is used by the existing filter SCSS architecture.
15. **Never** implement rejected Option **4B** (overloading `data-ashlar-filter-options` with data-loading / readiness semantics), **1A**, or **2A**.
16. **Never** add a component-local `MutationObserver` inside `filter.js` — extend the **existing** `onSubtreeChange` hook (near lines `703–731` of `components/filter/src/filter.js`).
17. **Never** add arbitrary timeouts or polling timers for async option arrival.
18. **Never** modify `C:\laragon\www\meridian-operations` coordinators or remove Meridian workarounds without explicit approval.
19. **Never** commit, push, publish, create a release, or bump the `package.json` version.
20. **Semantic Block Replacement & Immediate Syntax Check:** Line numbers are navigation hints only. Locate every target by function/method name and exact surrounding source context (`Before` → `After`). Replace complete semantic blocks — never perform blind line-number splicing. Immediately run `node --check <file>` on every modified `.js` file before building. If the live source context differs from the expected block, **STOP** immediately and report the discrepancy.

> **Ordered Internal Checkpoints:**
> - **Checkpoint 3.1:** `components/filter/src/filter-model.js` + `tests/filter.test.js` (`node --check` + `node --test tests/filter.test.js`)
> - **Checkpoint 3.2:** `components/persist/src/persist.js` (1-line `persist.shouldPersist` hook) + `components/filter/src/filter.js` + `node --check` + build + headless suites

---

## 2. Mandatory Per-Phase Quality Gates (7-Step Protocol)

1. Inspect `git -c core.safecrlf=false diff -- components/filter/` before editing to verify exact `v3.3.0` working-tree state and line numbers.
2. Implement **ONLY** the approved scope of Phase 3 (Batch 3 — async checkbox filter preservation for `hash`, `query`, and `persist` modes).
3. Add permanent regression tests (unit + headless Chrome) reproducing the confirmed failure modes — verify where practical that new assertions **fail before the fix** and **pass after the fix**.
4. Rebuild bundles with `node scripts/build.mjs` and run Phase 3 targeted unit tests and headless Chrome suites.
5. Inspect `git -c core.safecrlf=false diff` on `components/filter/src/filter.js` and `components/filter/src/filter-model.js` to confirm **100%** of `v3.3.0` range-filter and CSS active-state code is preserved untouched.
6. **STOP** and report a structured **PASS / FAIL** summary at the end of Phase 3 — **NEVER** proceed to Phase 4 in the same session.
7. **STOP IMMEDIATELY** and report if any unresolved public contract ambiguity or unexpected conflict with pre-existing working-tree changes appears.

---

## 3. Pre-Edit Inspection Checklist (Read-Only)

```powershell
git -C "C:\laragon\www\ln-ashlar" -c core.safecrlf=false diff -- components/filter/src/filter-model.js components/filter/src/filter.js components/persist/src/persist.js
```

Read-only reference files to confirm interaction semantics:
- `components/core/hash.js` (`lines 119–134`): `hashFilterEncode` / `hashFilterDecode`.
- `components/core/query.js` (`lines 89–100`): `queryFilterEncode` / `queryFilterDecode`.
- `components/persist/src/persist.js` (`lines 64–81`): `_persistSink` pre-populates `data-ashlar-filter-values` from `localStorage` and installs `observeAttributes` on `data-ashlar-filter-values` (deleting `localStorage` whenever `data-ashlar-filter-values` is removed / becomes `null`).
- `theme/config/mixins/_filter.scss` (`line 60`): `&:has(+ [data-ashlar-popover] [data-ashlar-filter-values])` lights up the active trigger indicator purely from the presence of `data-ashlar-filter-values`.
- `components/table-coordinator/src/table-coordinator.js` (`lines 212–227`): Clear All clicks `[data-ashlar-filter-reset]` and dispatches `change`.

### Working-Tree `v3.3.0` Constraint
- `components/filter/src/filter-model.js` (286 lines) and `components/filter/src/filter.js` (737 lines) already contain local `v3.3.0` changes for **range filters** (`data-ashlar-filter-range`, `encodeRangeValues`, `decodeRangeValues`, `rangeToRecordBounds`, `diffRangeState`, `_renderRange`) and CSS active-state `data-ashlar-filter-values` handling.
- **Scope all Phase 3 async pending-option logic strictly to checkbox roots (`!dom.hasAttribute(RANGE_ATTR)`).** Leave all range-filter logic 100% untouched.

### 3.1 Minimal 1-Line Writeback-Deferral Hook in `components/persist/src/persist.js` (near line `67`)
To prevent a conflict between `persist.js` deleting `localStorage` and `theme/config/mixins/_filter.scss:60` showing a false active indicator while zero async options match, extend the existing `entry.persist` contract (already used by `persist.hashActive(el)` — zero sibling imports, zero local observers, zero new public attributes!):

Inside `observeAttributes([persist.attr], function (changedEl, name) { ... })` in `components/persist/src/persist.js` (immediately after `if (persist.hashActive && persist.hashActive(changedEl)) return;`):
```js
if (persist.shouldPersist && !persist.shouldPersist(changedEl)) return;
```

In `components/filter/src/filter.js`'s `registerComponent(..., { persist: { ... } })` (navigation hint: lines `731–735`):
```js
persist: {
	attr: VALUES_ATTR,
	hashActive: function (el) { return !!resolveHashNamespace(el, 'filter') || !!_resolveFilterQueryParam(el); },
	shouldPersist: function (el) { return !(el[DOM_ATTRIBUTE] && el[DOM_ATTRIBUTE]._pendingSelection); }
}
```
Now **`persist`, `hash`, `query`, and `attr` modes ALL share one clean invariant**:
- `data-ashlar-filter-values` in the DOM holds **only actually resolved active options** (absent at 0 matches -> CSS active indicator stays **off** accurately; `"a"` when only `a` matches -> CSS active indicator turns **on** accurately).
- `localStorage` retains the **full authoritative pending selection** (`"a,c"`) while `inst._pendingSelection` is non-null, and flushes cleanly once resolved or superseded by explicit user interaction/reset.

---

## 4. Exact Changes in `components/filter/src/filter-model.js` (Append After Line `286`)

Add pure, DOM-free helper `reconcilePendingFilter(pending, descriptors)`:

```js
/**
 * Reconciles a pending checkbox filter selection against currently mounted input descriptors.
 *
 * @param {{ key: string|null, values: string[] } | null} pending
 * @param {Array<{ key: string|null, value: string, checked: boolean, isReset: boolean }>} descriptors
 * @returns {{
 *   hasNonResetOptions: boolean,
 *   resolvedKey: string|null,
 *   matchedValues: string[],
 *   unresolvedValues: string[],
 *   allResolved: boolean
 * }}
 */
export function reconcilePendingFilter(pending, descriptors) {
	const list = Array.isArray(descriptors) ? descriptors : [];
	let firstKey = null;
	for (let i = 0; i < list.length; i++) {
		if (!firstKey && list[i].key) firstKey = list[i].key;
	}
	const resolvedKey = (pending && pending.key) ? pending.key : firstKey;

	let nonResetCount = 0;
	const available = new Set();
	for (let i = 0; i < list.length; i++) {
		const item = list[i];
		if (item.isReset) continue;
		if (resolvedKey && item.key && item.key !== resolvedKey) continue;
		nonResetCount++;
		if (item.value) available.add(item.value);
	}

	if (!pending || !Array.isArray(pending.values) || pending.values.length === 0) {
		return {
			hasNonResetOptions: nonResetCount > 0,
			resolvedKey,
			matchedValues: [],
			unresolvedValues: [],
			allResolved: true
		};
	}

	const matchedValues = [];
	const unresolvedValues = [];
	for (let i = 0; i < pending.values.length; i++) {
		const val = pending.values[i];
		if (available.has(val)) matchedValues.push(val);
		else unresolvedValues.push(val);
	}

	return {
		hasNonResetOptions: nonResetCount > 0,
		resolvedKey,
		matchedValues,
		unresolvedValues,
		allResolved: resolvedKey !== null && nonResetCount > 0 && unresolvedValues.length === 0
	};
}
```

---

## 5. Exact State Machine in `components/filter/src/filter.js` (Current file: 737 lines)

**Verified line hints (navigation only — match by function/context):** `_deriveActive`/`_applyInputValues` `70–99`; `AshlarFilter(dom)` fields `138–156`; `_onHashChange`/`_onPopState` `194–228`; checkbox boot restore `248–314`; `_onDomChange` `324–382` (all-checked collapse rule `347–365`); `_render()` `VALUES_ATTR` reconciliation `404–409` & URL writeback `448–457`; `destroy()` `604–608`; `_syncAttribute` `VALUES_ATTR` branch `675–690`; `onSubtreeChange` & `persist` registration `703–735`.

### 5.1 Imports & Minimal Helpers

1. Add `reconcilePendingFilter` to the import from `'./filter-model.js'`.
2. Extract `_collectDescriptors(dom)` and reuse it in `_deriveActive(self)`.
3. **Minimal pending state (1 field only — drop `source`, `_writeToken`, `_hasExpectedValuesAttr`, `_expectedValuesAttr`, `_forceNextValuesWrite`, and any `force` option):**
   - `this._pendingSelection = null;` — shape `{ key: string|null, values: string[] } | null`.
4. **Async `MutationObserver`-safe echo rule (in `_syncAttribute` `VALUES_ATTR` branch):**
   - Compare the live attribute value against the encoding of the currently checked non-reset inputs: if equal, it is a self-write or redundant — return.
   - If the attribute is absent, nothing is checked, and `instance._pendingSelection` is set — no-op (expected 0-match pending state).
   - Any other value is an external command: route it through `_applyPending(instance, initialKey, values)`.
5. **Persist vs CSS flush helper (used ONLY when user reset/selection clears a pending selection on a persisted root where `VALUES_ATTR` is already absent):**
   - `_flushPersistedSelection(inst)`: runs `inst.dom.setAttribute(VALUES_ATTR, '')` immediately followed by `inst.dom.removeAttribute(VALUES_ATTR)`. Core's echo guard (`mut.oldValue === current`) drops the first record and delivers `'' -> null` to `persist.js`, clearing `localStorage`.
6. **Simplified `_applyPending(inst, key, values)` -> returns `boolean` (`renderNeeded`):**
   - Callers decide whether to render via `queueBoot` or immediately.
   - Empty `values`: clears `_pendingSelection`, clears inputs, returns `true`.
   - Reconciles against `_collectDescriptors(inst.dom)` without falling back to `inst.queryParam`.
   - `allResolved`: clears `_pendingSelection`, applies values, returns `true`.
   - Partial match (`matchedValues.length > 0`): retains full `{ key: targetKey, values: values.slice() }` in `_pendingSelection`, applies `matchedValues`, returns `true`.
   - Zero matches: retains `{ key: targetKey, values: values.slice() }`, clears inputs, removes `VALUES_ATTR` (so CSS active indicator stays off while `persist.shouldPersist()` preserves `localStorage`), returns `true` only if `_lastSnapshot` previously had values.

### 5.2 Instance Field in `AshlarFilter(dom)`
Add idempotency guard (`if (dom[DOM_ATTRIBUTE]) return dom[DOM_ATTRIBUTE]; dom[DOM_ATTRIBUTE] = this;`) and a single private field:
`this._pendingSelection = null;`

### 5.3–5.8 Behavioral Contracts (replaces `_writeToken` / `_expectedValuesAttr` / `_forceNextValuesWrite`)
- **Boot restoration (checkbox roots only; leave `RANGE_ATTR` untouched):** Read authoritative values from hash, query, or `VALUES_ATTR`, pass to `_applyPending(this, initialKey, values)`, and if it returns `true`, schedule `this._render()` via `queueBoot`.
- **`_onHashChange` / `_onPopState`:** Call `_applyPending(self, initialKey, values)` (or `[]` when cleared) and render immediately if it returns `true`.
- **`_onDomChange`:** Clear `self._pendingSelection = null` on user interaction. On explicit reset or selection that cleared a pending selection on a persisted root where `VALUES_ATTR` was already absent, invoke `_flushPersistedSelection(self)` so `persist.js` deletes `localStorage`. On reset when `hadPending && self._lastSnapshot === null`, clear URL/storage without emitting a bogus `ashlar-filter:reset`.
- **`_render()`:** Write `VALUES_ATTR` from `encodeFilterValues(active.values)` (removing when empty). Skip URL `hashSet`/`querySet` writeback while `this._pendingSelection` is non-null.
- **`_syncAttribute` (`VALUES_ATTR` branch):** Apply the live-DOM echo rule from §5.1.4; route external checkbox updates through `_applyPending(instance, initialKey, values)`.
- **`destroy()`:** Set `this._pendingSelection = null;` right after `this._destroyed = true;`.

### 5.9 Extend Existing `onSubtreeChange` (navigation hint: lines `703–731`) — Zero Local `MutationObserver`
Replace the body of `onSubtreeChange` inside `registerComponent(...)`:

```js
		onSubtreeChange: function (host, mut) {
			if (mut.addedNodes.length === 0 && mut.removedNodes.length === 0) return;

			// Branch 1: Async option mutations inside a checkbox filter root.
			if (host.hasAttribute(DOM_SELECTOR) && !host.hasAttribute(RANGE_ATTR)) {
				const inst = host[DOM_ATTRIBUTE];
				if (inst && !inst._destroyed) {
					if (inst._pendingSelection) {
						const rec = reconcilePendingFilter(inst._pendingSelection, _collectDescriptors(host));
						if (rec.resolvedKey && !inst._pendingSelection.key) {
							inst._pendingSelection.key = rec.resolvedKey;
						}
						if (rec.hasNonResetOptions && rec.matchedValues.length > 0) {
							_applyInputValues(host, rec.resolvedKey, rec.matchedValues);
							if (rec.allResolved) {
								inst._pendingSelection = null;
							}
							inst._queueRender();
						}
					} else if (mut.removedNodes.length > 0) {
						const active = _deriveActive(inst);
						if (active.values.length === 0) {
							_applyInputValues(host, null, []);
						}
						if (inst._lastSnapshot && arraysDiffer(inst._lastSnapshot.values, active.values)) {
							inst._queueRender();
						}
					}
				}
			}

			// Branch 2: Preserve existing target container row/item mutation re-filtering.
			let targetId = null;
			let targetEl = null;

			if (host.hasAttribute(TARGET_ATTR)) {
				targetEl = host;
				targetId = host.getAttribute(TARGET_ATTR) || host.id;
			} else if (host.hasAttribute(DOM_SELECTOR)) {
				targetId = host.getAttribute(DOM_SELECTOR);
				targetEl = targetId ? document.getElementById(targetId) : null;
			}

			if (!targetId || !targetEl) return;

			const controls = document.querySelectorAll('[' + DOM_SELECTOR + '="' + targetId + '"]');
			for (let i = 0; i < controls.length; i++) {
				const inst = controls[i][DOM_ATTRIBUTE];
				if (inst && !inst._destroyed && !inst._delegated) {
					const active = _deriveActive(inst);
					if (active.values.length > 0) {
						inst._queueDomFilter();
					}
				}
			}
		},
```

---

## 6. Explicit Architectural Boundary Flag (Report in Phase 3 Summary)

Because Option **4B** is rejected and no new public readiness attribute is authorized, `ashlar-filter` **cannot infer definitive option-list completion** from partial DOM mutations alone. Consequently:
- Unmatched pending values in a deep-linked URL hash/query or `localStorage` remain preserved non-destructively in `_pendingSelection` until:
  1. matching checkboxes mount via `onSubtreeChange`,
  2. the user clicks a filter checkbox, clicks Reset, or triggers Clear All,
  3. external `hashchange` / `popstate` / `VALUES_ATTR` removal clears it, OR
  4. an application coordinator owning the domain store explicitly prunes deleted IDs.
- Flag this clearly in the Phase 3 report (it directly informs Category C1 in Phase 4's Meridian audit).

---

## 7. Exact Regression Coverage (All 14 Mandatory Tests)

### 7.1 Unit Tests (`tests/filter.test.js` — append pure tests for `reconcilePendingFilter`)
- Zero non-reset options (`hasNonResetOptions: false`, `allResolved: false`, `matchedValues: []`, `unresolvedValues: ['a', 'b']`).
- Partial match (`matchedValues: ['a']`, `unresolvedValues: ['b']`, `allResolved: false`).
- Full match (`matchedValues: ['a', 'b']`, `unresolvedValues: []`, `allResolved: true`).
- Key fallback from first descriptor when `pending.key` is `null` (query/persist mode before key arrives).
- Ignores options belonging to a different `key` and ignores `isReset: true` sentinels.
- Empty/null pending returns `allResolved: true` with empty arrays.

### 7.2 Headless Chrome Suite (`tests/headless/filter-async.mjs` — new file using `./_harness.mjs`)
Load `BASE_URL + 'filter.html'` (ensuring `demo/dist/ashlar.iife.js` and filter CSS are active) and test **all 14 scenarios**:

1. **Hash boot with zero non-reset options:** `#ns:category:design,dev` with only reset checkbox -> zero premature `ashlar-filter:change`, hash stays `#ns:category:design,dev`, `data-ashlar-filter-values` is **absent**, reset checkbox stays checked.
2. **Async option arrival (single batch) after hash boot:** Append `design` and `dev` checkboxes -> both checked, reset unchecked, `data-ashlar-filter-values="design,dev"`, **exactly 1** `ashlar-filter:change` with `values: ['design', 'dev']`, hash intact.
3. **Query boot with zero non-reset options AND mismatched `queryParam` vs `data-ashlar-filter-key`:** Set `data-ashlar-query="category"` and URL `?category=42,99` with zero `[data-ashlar-filter-key]` inputs at boot -> query preserved, `data-ashlar-filter-values` absent until options mount; then mount `<input data-ashlar-filter-key="category_id" data-ashlar-filter-value="42">` and `"99"` -> `_pendingSelection.key` adopts `'category_id'` (NOT `'category'`), both options check, and filter applies.
4. **Persist boot with zero non-reset options:** Pre-seed `localStorage` `'design,dev'` on `[data-ashlar-persist]` root -> `data-ashlar-filter-values` is **absent** (so CSS `:has([data-ashlar-filter-values])` does NOT show a false active state!), while `persist.shouldPersist()` keeps `localStorage` `'design,dev'` intact (NOT deleted!); once options mount, both checkboxes check, `data-ashlar-filter-values="design,dev"` appears, and filter applies.
5. **Incremental option arrival across 3 separate DOM mutations (hash, query, AND persist modes) WITH real `MutationObserver` flush between mutations:**
   - Pending selection = `['a', 'c']`.
   - Between **every** mutation below, yield with `await new Promise(r => setTimeout(r, 25))` so `MutationObserver` flushes `_syncAttribute` before the next mutation arrives!
   - Mutation 1 appends non-matching `b` -> hash/query/`localStorage` untouched, `VALUES_ATTR` still absent in **all 3 modes** (including `persist`).
   - Mutation 2 appends `a` -> `a` checked, `VALUES_ATTR="a"` in **all 3 modes**, `change` fires with `['a']`, **URL hash/query still retains `a,c` AND `localStorage` still retains `a,c`** (confirming the async echo guard did NOT wipe `_pendingSelection`!).
   - Mutation 3 appends `c` -> `a` and `c` both checked, `VALUES_ATTR="a,c"`, `change` fires with `['a', 'c']`, `_pendingSelection` cleared.
6. **User checkbox click supersedes pending state:** Mount at least 3 non-reset options (`a`, `b`, `d`) alongside a reset sentinel while `c` remains unresolved and `a` is matched (`d` stays unchecked so `filter.js`'s all-checked collapse-to-reset rule does NOT trigger!). User clicks `b` -> `_pendingSelection` cleared, URL/`localStorage` becomes `a,b` (unresolved `c` dropped).
7. **User reset click supersedes pending state (both 0-matched and partially-matched):** Clicking `[data-ashlar-filter-reset]` clears `_pendingSelection`, removes `data-ashlar-filter-values` (force-flushing `persist.js` even when `VALUES_ATTR` was already absent at 0 matches), clears hash/query/`localStorage`, and emits no bogus `ashlar-filter:reset` when previously never active.
8. **`table-coordinator` Clear All click:** Clears resolved or partially-resolved async filter and removes URL/storage state.
9. **External `hashchange` (Back/Forward):** Cleanly updates selection / `_pendingSelection` whether options are already mounted or still missing, with zero loops.
10. **External `popstate` (`data-ashlar-query` mode):** Cleanly updates selection / `_pendingSelection` with zero loops.
11. **Batched rapid append (20 option `<li>` nodes in one synchronous loop):** Coalesced by `createBatcher` -> fires `ashlar-filter:change` **exactly once**, zero observer loops.
12. **`filter.destroy()` while pending:** Destroying before options arrive clears `_pendingSelection`; subsequent option appends, `hashchange`, and `popstate` cause zero errors and zero events.
13. **Range filters (`data-ashlar-filter-range="number"` & `"date"`):** Verified regression-free with `hash`, `query`, `persist`, and `data-ashlar-filter-values` active-state attribute.
14. **CSS active-state indicator (ALL modes including `persist`):** Verify `[data-ashlar-popover-for] + [data-ashlar-popover] [data-ashlar-filter-values]` does NOT match while 0 async `hash`, `query`, OR `persist` options have resolved, matches once >=1 option resolves, and clears on reset.

---

## 8. Verification Commands & PASS / FAIL Exit Gate

Run from `C:\laragon\www\ln-ashlar`:

```powershell
# 1. Targeted unit tests
node --test tests/filter.test.js tests/core-matching.test.js tests/hash-codecs.test.js tests/query-codecs.test.js

# 2. Rebuild master + standalone bundles
node scripts/build.mjs

# 3. Targeted headless Chrome suites (verify all 8 names appear in summary table!)
node tests/headless/run-all.mjs filter table-filter table table-seed persist spa store-usecase filter-async

# 4. Schema & event catalog checks (confirm data-ashlar-filter-options untouched!)
npm run sync:schemas:check
npm run sync:events:check

# 5. Diff cleanliness check
git -c core.safecrlf=false diff --stat -- components/filter/src/filter-model.js components/filter/src/filter.js components/persist/src/persist.js
```

### Exit Gate Criteria (ALL must PASS before reporting DONE):
- [ ] All 4 unit test files exit `0` with zero failures.
- [ ] `node scripts/build.mjs` succeeds cleanly.
- [ ] `run-all.mjs` table shows **8/8 passed**, `0 ✗`, `0` timeouts.
- [ ] `sync:schemas:check` and `sync:events:check` exit `0`.
- [ ] `data-ashlar-filter-options` and `v3.3.0` range-filter logic untouched.
- [ ] Zero component-local `MutationObserver`s added to `filter.js`.
- [ ] Zero files in `C:\laragon\www\meridian-operations` modified.
- [ ] **Phase 3 session ends with structured PASS / FAIL summary (explicitly flagging the unmatched-value pruning boundary). Do NOT start Phase 4.**
