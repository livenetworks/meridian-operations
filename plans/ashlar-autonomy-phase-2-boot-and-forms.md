# Ashlar Lifecycle & Component Autonomy — Phase 2 (Batch 2 — P0): Boot Drain Ordering, Form Autonomy & Two-Phase Repeater Restore

> **Target Repository:** `C:\laragon\www\ln-ashlar` (`@livenetworks/ashlar`)
> **Reference Consumer (Read-Only):** `C:\laragon\www\meridian-operations`
> **Parent Specification:** `C:\laragon\www\meridian-operations\plans\ASHLAR-LIFECYCLE-AUTONOMY-PLAN.md` (v2 — Section 3: Decisions **2B**, **3A all 4 measures**, **3B-i**, **3C**)
> **Executor Model Target:** **Helium** — Execute **strictly Phase 2** in this session and **STOP** after the Phase 2 exit gate.
> **Prerequisite:** Phase 1 (`ashlar-autonomy-phase-1-teardown.md`) completed and passing — specifically `components/validate/src/validate.js` has the simplified `_onSubmit` capture-phase gate, and `components/core/form.js` exports `bindFormReset`.

---

## 1. Mandatory Global Implementation Rules (Enforced in Every Phase)

1. Follow `@livenetworks/ashlar` engineering doctrine, repository conventions, `DOCTRINE.md`, and applicable project instructions. Consult the `ln-ashlar` MCP server (`version: "next"`) whenever verifying component contracts.
2. Keep changes minimal, focused, and idiomatic to Ashlar.
3. Maintain Vanilla JavaScript, IIFE component registration, Two-Tier separation (`src/{name}-model.js` pure domain logic vs `src/{name}.js` DOM shell), the Attribute Bridge pattern, Command & Query Separation (CQS), and the existing central `MutationObserver` lifecycle.
4. Maintain **zero sibling imports** and **zero direct cross-component mutation calls**.
5. Keep public control state in DOM attributes. Keep transient operational state private in JS memory and bounded to its lifecycle.
6. Use existing `components/core` primitives whenever appropriate.
7. Preserve the **2-Consumer Lifting Rule** (including *Shared Infrastructure, Minimal Component Responsibility*): reuse `bindFormReset` in `options`, and place shared cross-bundle `Symbol.for` keys (`VALIDATION_OUTCOME`, `RUNTIME_PENDING_VALUE`) in `components/core/form.js` with no `window.Ashlar` exposure.
8. Do not introduce hardcoded UI text, unnecessary configuration attributes, speculative abstractions, or unrelated refactoring.
9. Preserve existing public APIs, event contracts, and synchronous behavior except where explicitly revised by the approved v2 plan.
10. Maintain full compatibility with **both** the master bundle (`dist/ashlar.js`, `dist/ashlar.iife.js`) **and** standalone component IIFE bundles (`components/<name>/<name>.js`).
11. Inspect `git status` and `git -c core.safecrlf=false diff` on target files **before** editing. Preserve all existing unrelated working-tree changes (including Phase 1 work, ongoing `v3.3.0` `filter`/`table`/`table-coordinator` work, and untracked files).
12. Build upon existing local modifications. **Never** overwrite, revert, reset, stash, or discard them.
13. Modify source-of-truth files only (`components/*/src/*.js`, `components/core/*.js`, `docs-mcp/**`, `components/*/README.md`, `tests/**`). Regenerate built bundles (`node scripts/build.mjs`) and catalogs (`npm run sync:schemas`, `npm run sync:events`) exclusively via repository scripts — **never** hand-edit generated bundles or generated JSON schemas.
14. **Never** modify `data-ashlar-filter-options` (deliberately CSS-only in `scripts/sync-schemas.mjs`).
15. **Never** implement rejected Options **1A**, **2A** (skipping `addedNodes` during boot holds), or **4B**.
16. **Never** introduce Option **3B-ii** (clear-on-confirmed-success). Preserve `autosave` clear-on-valid-submit semantics.
17. **Never** modify `C:\laragon\www\meridian-operations` coordinators or remove Meridian workarounds without explicit approval.
18. **Never** commit, push, publish, create a release, or bump the `package.json` version.
19. **Never** put `file://` links inside markdown files in `C:\laragon\www\ln-ashlar` (`scripts/check-doc-links.mjs` hard-fails `npm test` on any `file:` link; use repo-relative markdown links only).
20. **Semantic Block Replacement & Immediate Syntax Check:** Line numbers are navigation hints only. Locate every target by function/method name and exact surrounding source context (`Before` → `After`). Replace complete semantic blocks — never perform blind line-number splicing. Immediately run `node --check <file>` on every modified `.js` file before building. If the live source context differs from the expected block, **STOP** immediately and report the discrepancy.

> **Ordered Internal Checkpoints (execute sequentially, running `node --check` after each JS file edit):**
> - **Checkpoint 2.1:** `components/core/lifecycle.js`, `components/core/form.js`, `components/core/helpers.js`, `components/core/index.js`
> - **Checkpoint 2.2:** `components/validate/src/validate.js` (outcome stamping)
> - **Checkpoint 2.3:** `components/options/src/options.js` + `components/autosave/src/autosave.js`
> - **Checkpoint 2.4:** `components/repeater/src/repeater-model.js` + `components/repeater/src/repeater.js`
> - **Checkpoint 2.5:** Minimal doc/catalog sync, build, unit tests, and headless verification

---

## 2. Mandatory Per-Phase Quality Gates (7-Step Protocol)

1. Inspect `git diff` on all Phase 2 target files before editing and confirm Phase 1's simplified `_onSubmit` gate (`components/validate/src/validate.js`) and `bindFormReset` (`components/core/form.js`) are present.
2. Implement **ONLY** the approved scope of Phase 2 (Batch 2 — 2B, 3A all 4 measures, 3B-i, 3C two-phase restore, AJAX ordering verification).
3. Add permanent regression tests (unit + headless Chrome) reproducing the confirmed failure modes — verify where practical that new assertions **fail before the fix** and **pass after the fix**.
4. Run `npm run sync:schemas`, `npm run sync:events`, and `node scripts/build.mjs`, then run Phase 2 targeted unit tests and targeted headless Chrome suites.
5. Inspect `git -c core.safecrlf=false diff` on every touched file to verify zero unintended edits and zero clobbered `v3.3.0` / Phase 1 changes.
6. **STOP** and report a structured **PASS / FAIL** summary at the end of Phase 2 — **NEVER** proceed to Phase 3 in the same session.
7. **STOP IMMEDIATELY** and report if any unresolved public contract ambiguity or unexpected conflict with pre-existing working-tree changes appears.

---

## 3. Pre-Edit Inspection Checklist (Read-Only)

```powershell
git -C "C:\laragon\www\ln-ashlar" -c core.safecrlf=false status --short
git -C "C:\laragon\www\ln-ashlar" -c core.safecrlf=false diff -- components/core/lifecycle.js components/core/form.js components/core/helpers.js components/core/index.js components/validate/src/validate.js components/autosave/src/autosave.js components/options/src/options.js components/repeater/src/repeater.js components/repeater/src/repeater-model.js components/ajax/src/ajax.js
```

Also inspect (read-only) interaction points:
- `components/index.js` (`lines 9–88`): registration order `include` → `form` → `validate` → `ajax` → `router` → ... → `repeater` → `translations` → `autosave` → ... → `data-coordinator` → ... → `options` → `stat`.
- `components/include/src/include.js` (`lines 32–100`): dynamic template hosts taking/releasing holds.
- `components/router/src/router.js` (`lines 406–408`): mounting route templates into outlet.
- `components/form/src/form.js` (`lines 71–81`): `fill()` dispatching synthetic `input`/`change`.
- `components/data-coordinator/src/data-coordinator.js` (`lines 408–421`): `document` bubble-phase submit handler checking `e.defaultPrevented`.
- Construction-time data requests (to verify in integration tests): `components/list/src/list.js:428`, `components/chart/src/chart.js:74`, `components/options/src/options.js:32`, `components/stat/src/stat.js:32`, vs deferred `components/table/src/table.js:513`.

---

## 4. Gap 2 (Decision 2B) — Boot Drain Awareness & Deferred Initial `autosave` Restore

### 4.1 Why All Three Initial Boot Topologies Must Be Covered
1. **`include` hold drain (`_bootHolds > 0`):** `releaseInit()` drains `_bootQueue` synchronously in FIFO order. Because `components/index.js` registers `include` → `router` → `repeater` → `autosave` *before* `<script type="module">` project coordinators, `router` mounts the form and `autosave` initializes while project coordinators are still waiting at the tail of `_bootQueue`.
2. **`defer` library + `<script type="module">` coordinator WITHOUT `include` holds (`_bootHolds === 0`):** Under HTML5 script execution, when `<script src="ashlar.iife.js" defer>` executes, `document.readyState` is already `'interactive'` (`!== 'loading'`), so `registerComponent` runs `boot()` synchronously during `ashlar.iife.js` evaluation **before** subsequent `<script type="module" src="coordinator.js">` tags evaluate and before `DOMContentLoaded` fires.
3. **Dynamic nodes arriving during an active hold or during `_bootQueue` drain:** A route template mounted during `_bootQueue` drain (or by a tail coordinator) triggers `MutationObserver` in the immediately following microtask.

### 4.2 Exact Changes in `components/core/lifecycle.js` (navigation hints: lines `40–86`, `592–599`)

**DO NOT** modify `_handleChildListMutation` (`addedNodes` must NOT be skipped during holds, dynamic `include` hosts must NOT be blocked, `removedNodes` cleanup must NOT be delayed, and NO polling timers may be introduced).

Locate the complete **Loader Gate State & Primitives** block (starting at `// ─── Loader Gate State & Primitives` through the closing `}` of `queueBoot`, navigation hint: lines `40–86` of `components/core/lifecycle.js`, ending just before `// ─── Shared Attribute Observer`) and replace the entire semantic block with:

```js
// ─── Loader Gate State & Primitives ──────────────────────
function _scheduleAfterBootFlush() {
	if (typeof window === 'undefined' || !window.Ashlar) return;
	if (!window.Ashlar._domReady || (window.Ashlar._bootHolds || 0) > 0 || window.Ashlar._bootDraining) return;
	window.Ashlar._bootFlushPending = true;
	if (window.Ashlar._afterBootMicrotaskQueued) return;
	window.Ashlar._afterBootMicrotaskQueued = true;
	queueMicrotask(_flushAfterBoot);
}

function _flushAfterBoot() {
	if (typeof window === 'undefined' || !window.Ashlar) return;
	window.Ashlar._afterBootMicrotaskQueued = false;
	if (!window.Ashlar._domReady || (window.Ashlar._bootHolds || 0) > 0 || window.Ashlar._bootDraining) {
		return;
	}
	window.Ashlar._bootFlushPending = true;
	try {
		while (
			window.Ashlar._afterBootQueue &&
			window.Ashlar._afterBootQueue.length > 0 &&
			(window.Ashlar._bootHolds || 0) === 0 &&
			!window.Ashlar._bootDraining
		) {
			const callbacks = window.Ashlar._afterBootQueue;
			window.Ashlar._afterBootQueue = [];
			for (let i = 0; i < callbacks.length; i++) {
				try {
					callbacks[i]();
				} catch (err) {
					console.error('[ashlar-core] afterBoot callback failed', err);
				}
				if ((window.Ashlar._bootHolds || 0) > 0 || window.Ashlar._bootDraining) {
					const remaining = callbacks.slice(i + 1);
					if (remaining.length > 0) {
						window.Ashlar._afterBootQueue = remaining.concat(window.Ashlar._afterBootQueue || []);
					}
					break;
				}
			}
		}
	} finally {
		window.Ashlar._bootFlushPending = false;
	}
}

function _markDomReady() {
	if (typeof window === 'undefined') return;
	window.Ashlar = window.Ashlar || {};
	if (window.Ashlar._domReady) return;
	window.Ashlar._domReady = true;
	_scheduleAfterBootFlush();
}

if (typeof window !== 'undefined') {
	window.Ashlar = window.Ashlar || {};
	window.Ashlar._bootHolds = window.Ashlar._bootHolds || 0;
	window.Ashlar._bootQueue = window.Ashlar._bootQueue || [];
	window.Ashlar._afterBootQueue = window.Ashlar._afterBootQueue || [];
	window.Ashlar._bootDraining = Boolean(window.Ashlar._bootDraining);
	window.Ashlar._bootFlushPending = Boolean(window.Ashlar._bootFlushPending);
	if (window.Ashlar._domReady === undefined) {
		const readyState = (typeof document !== 'undefined') ? document.readyState : 'complete';
		if (readyState === 'complete') {
			window.Ashlar._domReady = true;
		} else {
			// Do NOT use a setTimeout(..., 0) fallback when readyState === 'interactive':
			// defer scripts run while readyState is already 'interactive' BEFORE subsequent
			// <script type="module"> coordinator graphs finish fetching. DOMContentLoaded is
			// guaranteed by HTML5 to fire only after all defer and static module scripts evaluate;
			// window.load covers late script injection between DOMContentLoaded and load.
			window.Ashlar._domReady = false;
			if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
				document.addEventListener('DOMContentLoaded', _markDomReady, { once: true });
			}
			if (typeof window.addEventListener === 'function') {
				window.addEventListener('load', _markDomReady, { once: true });
			}
		}
	}
}

export function holdInit() {
	if (typeof window !== 'undefined') {
		window.Ashlar = window.Ashlar || {};
		window.Ashlar._bootHolds = (window.Ashlar._bootHolds || 0) + 1;
	}
}

export function releaseInit() {
	if (typeof window !== 'undefined') {
		window.Ashlar = window.Ashlar || {};
		window.Ashlar._bootHolds = Math.max(0, (window.Ashlar._bootHolds || 0) - 1);
		if (window.Ashlar._bootHolds === 0 && !window.Ashlar._bootDraining) {
			window.Ashlar._bootDraining = true;
			try {
				while (window.Ashlar._bootQueue && window.Ashlar._bootQueue.length > 0 && window.Ashlar._bootHolds === 0) {
					const queue = window.Ashlar._bootQueue;
					window.Ashlar._bootQueue = [];
					for (let i = 0; i < queue.length; i++) {
						try {
							queue[i]();
						} catch (err) {
							console.error('[ashlar-core] boot callback failed', err);
						}
						if ((window.Ashlar._bootHolds || 0) > 0) {
							const remaining = queue.slice(i + 1);
							if (remaining.length > 0) {
								window.Ashlar._bootQueue = remaining.concat(window.Ashlar._bootQueue || []);
							}
							break;
						}
					}
				}
			} finally {
				window.Ashlar._bootDraining = false;
			}
			if (window.Ashlar._bootHolds === 0) {
				_scheduleAfterBootFlush();
			}
		}
	}
}

export function pendingCount() {
	return (typeof window !== 'undefined' && window.Ashlar) ? (window.Ashlar._bootHolds || 0) : 0;
}

export function isBootDraining() {
	if (typeof window === 'undefined' || !window.Ashlar) return false;
	return Boolean(
		(window.Ashlar._bootHolds || 0) > 0 ||
		window.Ashlar._bootDraining ||
		window.Ashlar._bootFlushPending ||
		!window.Ashlar._domReady
	);
}

export function queueBoot(fn) {
	if (typeof window !== 'undefined') {
		window.Ashlar = window.Ashlar || {};
		window.Ashlar._bootHolds = window.Ashlar._bootHolds || 0;
		window.Ashlar._bootQueue = window.Ashlar._bootQueue || [];

		if (window.Ashlar._bootHolds > 0) {
			window.Ashlar._bootQueue.push(fn);
		} else {
			setTimeout(fn, 0);
		}
	} else {
		fn();
	}
}

export function afterBoot(fn) {
	if (typeof fn !== 'function') return;
	if (typeof window === 'undefined' || !isBootDraining()) {
		fn();
		return;
	}
	window.Ashlar._afterBootQueue = window.Ashlar._afterBootQueue || [];
	window.Ashlar._afterBootQueue.push(fn);
	_scheduleAfterBootFlush();
}
```

Also inside `registerComponent` (navigation hint: `components/core/lifecycle.js` lines `592–599`), expose on `window.Ashlar`:
```js
window.Ashlar.isBootDraining = isBootDraining;
window.Ashlar.afterBoot = afterBoot;
```

### 4.3 Re-exports in `components/core/helpers.js` & `components/core/index.js`
- `components/core/helpers.js` line `29`: add `isBootDraining, afterBoot` from `./lifecycle.js`.
- `components/core/index.js` line `1`: add `isBootDraining, afterBoot` from `./helpers.js`.

*(Timing guarantee: Once `_flushAfterBoot()` completes, `_bootFlushPending` is `false` and `_domReady` is `true`, so explicit post-boot `window.Ashlar.ashlarAutosave(container)` calls and post-boot SPA `router.navigate(...)` mounts see `isBootDraining() === false` and restore **synchronously** — preserving `tests/headless/autosave.mjs:184–246` unmodified!)*

---

## 5. Gap 3B (Decision 3B-i) — Standalone-Bundle-Safe `SubmitEvent` Validation Outcome

### 5.1 Shared Cross-Bundle Symbols in `components/core/form.js` & `components/core/index.js`

**DO NOT** use a module-private `WeakMap` (breaks standalone IIFE bundles where `validate.js` and `autosave.js` do not share closure scope). **DO NOT** read `invalidFields.length` mid-dispatch. **DO NOT** rely on `e.defaultPrevented` alone (`ajax.js` and `data-coordinator.js` also call `e.preventDefault()` on **valid** submits). **DO NOT** store a form-wide boolean. **DO NOT** expose these symbols on `window.Ashlar` (`Symbol.for(...)` is already shared across bundles).

Export two constants from `components/core/form.js` (and re-export from `components/core/index.js`; leave `helpers.js` untouched):
- `export const VALIDATION_OUTCOME = Symbol.for('ashlar.validate.outcome');` — boolean attached directly to the exact `SubmitEvent` (`true` = valid, `false` = blocked).
- `export const RUNTIME_PENDING_VALUE = Symbol.for('ashlar.form.runtimePendingValue');` — string marker attached to a `<select>` element when `populateForm` / repeater `_populateRow` stamps an unresolved runtime `data-ashlar-value`.

### 5.2 Stamp Outcome in `components/validate/src/validate.js`
- Import `VALIDATION_OUTCOME` from `'../../core'`.
- Inside `_onSubmit`, immediately after `_collectInvalid(form, invalidFields)`:
  - Set `e[VALIDATION_OUTCOME] = invalidFields.length === 0;`.
  - If valid, return normally; if invalid, keep the existing `e.preventDefault()`, `invalidFields.sort(compareDocumentOrder)`, and focus first invalid field.

### 5.3 AJAX Dynamic Subtree Ordering Verification (`components/ajax/src/ajax.js`)
- Already covered by Phase 1 headless section 18 (`tests/headless/lifecycle-teardown.mjs`).
- Verify `ajax` + `validate` continue to block `ashlar-ajax:before-start` / `fetch` when invalid, allow valid submits, and preserve `[data-ashlar-data-coordinator-scope]` precedence.

---

## 6. Gap 3A — Async `<select data-ashlar-options>` & `autosave` Timer Safety (All 4 Mandatory Measures)

### 6.1 Conditional `data-ashlar-value` Stamping in `components/core/form.js` (`populateForm`) & `components/repeater/src/repeater.js` (`_populateRow`)

Currently both sites unconditionally stamp `data-ashlar-value` on every `<select>`. In both locations (importing `RUNTIME_PENDING_VALUE` in `repeater.js`), use this contract:
- Convert incoming value to `strVal = value == null ? '' : String(value)` and assign `el.value = strVal`.
- If `el.tagName === 'SELECT'`:
  - When `strVal !== '' && el.value !== strVal` (option not mounted yet): set `el[RUNTIME_PENDING_VALUE] = strVal` and `el.setAttribute('data-ashlar-value', strVal)`.
  - Otherwise (option already exists or `strVal === ''`): `delete el[RUNTIME_PENDING_VALUE]` and remove `data-ashlar-value` if present.

*(This lets `AshlarOptions` distinguish runtime draft values stamped before it constructed from true HTML-authored `data-ashlar-value` defaults on `form.reset()`.)*

### 6.2 Measure 3 — Contract for `components/options/src/options.js`

Reuse `bindFormReset` and `RUNTIME_PENDING_VALUE` from `'../../core'`. Do **NOT** introduce `_destroyed`, `_resetTimer`, `_form`, or `_syncingValueAttr` flags — the `data-ashlar-value` attribute **is** the single pending state.

- **`ATTRIBUTES`:** add `'data-ashlar-value'` with an idempotent `effect`.
- **Constructor:**
  - Read `attr = dom.getAttribute('data-ashlar-value')`.
  - Capture `this._authored = (attr !== null && dom[RUNTIME_PENDING_VALUE] !== attr) ? attr : null`.
  - Bind `ashlar-options:set-data` → `this._rebuild(e.detail.data || [])`.
  - Bind `change` → if `dom.hasAttribute('data-ashlar-value') && (e.isTrusted || dom.value !== '')`, remove `data-ashlar-value` and `delete dom[RUNTIME_PENDING_VALUE]`.
  - Bind reset via `this._formReset = bindFormReset(dom, cb)`:
    - If `this._authored` is non-empty: if an option matches `this._authored`, assign `dom.value = this._authored` and remove `data-ashlar-value`; else set `data-ashlar-value` to `this._authored` (and `delete dom[RUNTIME_PENDING_VALUE]`).
    - Otherwise remove `data-ashlar-value` and `delete dom[RUNTIME_PENDING_VALUE]`.
    - Cancelled resets invoke no callback and change nothing.
    - If a newer selection is committed after a reset in the same task (programmatic `dom.value` + `change`, or the `data-ashlar-value` effect applying a value), call `this._formReset.cancel()` so the deferred callback cannot overwrite it.
  - Dispatch initial `ashlar-options:request-data`.
- **`_rebuild(records)`:**
  - Target value is `dom.getAttribute('data-ashlar-value')` if present, else `dom.value`.
  - Rebuild non-placeholder `<option>` nodes (preserving `option[value=""]`).
  - If target matches an option (or `target === ''` with placeholder present), select it and remove `data-ashlar-value` + `delete dom[RUNTIME_PENDING_VALUE]`.
  - Otherwise leave `data-ashlar-value` intact (empty/partial snapshots must not discard unresolved pending values).
- **`data-ashlar-value` effect (safe under async `MutationObserver`):**
  - If attribute is present and a matching `<option>` exists → set `dom.value`, remove attribute, and `delete dom[RUNTIME_PENDING_VALUE]`.
  - Otherwise do nothing (no echo-suppression flags needed).
- **`destroy()`:** remove `ashlar-options:set-data` and `change` listeners, call `this._formReset.dispose();`, and delete `this.dom[DOM_ATTRIBUTE]`.

### 6.3 Measures 1, 2, 4 + Gap 2B + Gap 3B-i + Gap 3C in `components/autosave/src/autosave.js`

Import `afterBoot`, `dispatch`, `dispatchCancelable`, `isBootDraining`, `populateForm`, `registerComponent`, `serializeForm`, `VALIDATION_OUTCOME`, `warn` from `'../../core'`.

Keep all 4 approved measures, Measure 4's `_serializeAutosaveDraft(form)` (preserving unresolved pending `<select data-ashlar-options>` values without changing public `serializeForm`), and Gap 2B's deferred initial restore (keeping explicit post-boot remounts and post-boot SPA route mounts synchronous).

**Minimal state flags (only 2):**
- `let isRestoring = false;` — wraps `_restore()`'s `prepare-restore` → `populateForm` → synthetic `input`/`change` in `try / finally`, blocking both immediate saves and debounce timer scheduling.
- `let restorePending = true;` — set `false` on initial restore execution, user `input`/`change`/`focusout`, `reset`, `submit`, clear button click, or `destroy()`.
- `let inputTimer = null;` — cancelled via `_cancelInputTimer()` on `_clear()`, `reset`, clear click, `submit` (flushing `_save()` first when `e[VALIDATION_OUTCOME] === false`), and `destroy()`.
- Define `this._cancel = function () { restorePending = false; _cancelInputTimer(); };` and invoke it in `destroy()` (do **NOT** call `_clear()` in `destroy()`).
- In `_onSubmit(e)`: if `e[VALIDATION_OUTCOME] === false`, flush any pending `inputTimer` edit and keep the draft; otherwise cancel `inputTimer` and `_clear()`.
- In `_runInitialRestore()`: bail unless `restorePending && form.isConnected && form[DOM_ATTRIBUTE] === self`, then set `restorePending = false` and call `_restore()`.
- In `_restore()`: validate payload shape (`plain object`), dispatch cancelable `before-restore`, abort if `defaultPrevented`, run `prepare-restore` → `populateForm` → synthetic `input`/`change` inside `isRestoring` `try / finally`, then dispatch `restored`.

---

## 7. Gap 3C — Two-Phase `repeater` Restoration (`ashlar-autosave:prepare-restore`)

### 7.1 Pure Model Helper in `components/repeater/src/repeater-model.js` (append after line `160`)

```js
export const MAX_AUTOSAVE_REPEATER_ROWS = 200;
export const MAX_SAFE_REPEATER_INDEX = 10000;

function _escapeRegExp(str) {
	return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts sorted unique non-negative integer row indices for `prefix` from a flat draft object.
 * Matches `${prefix}[N]` or `${prefix}[N][...]` where N is a canonical non-negative integer <= maxSafeIndex.
 * Rejects negative indices, leading-zero duplicates, non-numeric keys, and unsafe large indices.
 *
 * @param {Record<string, unknown>} data
 * @param {string} prefix
 * @param {number} [maxSafeIndex=MAX_SAFE_REPEATER_INDEX]
 * @returns {number[]}
 */
export function extractDraftRowIndices(data, prefix, maxSafeIndex = MAX_SAFE_REPEATER_INDEX) {
	if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
	if (typeof prefix !== 'string' || prefix.trim() === '') return [];
	const escaped = _escapeRegExp(prefix.trim());
	const re = new RegExp('^' + escaped + '\\[(0|[1-9]\\d*)\\](?:$|\\[)');
	const found = new Set();
	const keys = Object.keys(data);
	for (let i = 0; i < keys.length; i++) {
		const m = re.exec(keys[i]);
		if (!m) continue;
		const idx = Number(m[1]);
		if (Number.isInteger(idx) && idx >= 0 && idx <= maxSafeIndex) {
			found.add(idx);
		}
	}
	return Array.from(found).sort((a, b) => a - b);
}
```

### 7.2 DOM Shell Changes in `components/repeater/src/repeater.js` (Current file: 742 lines)

**Verified line hints (navigation only — match by function/context):** constructor fields `58–71`, form listener binding `137–141`, `_detectInitialNextIndex` `207–224`, `_populateRow` `<select>` branch **`348–353`**, `_ensureMin` **`479–486`**, `add()` index computation line **`559`** and `_nextIndex` update line **`584`**, `destroy()` form cleanup lines **`698–701`**.

1. Import `extractDraftRowIndices, MAX_AUTOSAVE_REPEATER_ROWS` from `./repeater-model.js`, and add `RUNTIME_PENDING_VALUE` to the import from `'../../core'`.
2. In constructor (near lines `58–71`): initialize `this._ssrItems = new WeakSet();` and `this._autoMinItems = new WeakSet();` before `this._nextIndex = this._detectInitialNextIndex();`. Also bind a delegated dirty listener on `dom` (removed in `destroy()`) so editing a placeholder row removes it from `this._autoMinItems`:
   ```js
   this._onDirtyItem = function (e) {
       const item = self._resolveItemFromDescendant(e.target);
       if (item) self._autoMinItems.delete(item);
   };
   dom.addEventListener('input', this._onDirtyItem);
   dom.addEventListener('change', this._onDirtyItem);
   ```
3. In `_detectInitialNextIndex()` (near lines `207–224`):
   - Mark each authored SSR row in `this._ssrItems.add(item);`.
   - Store the row's **actual** numeric bracket index (from its first `[name]` matching `/\[(\d+)\]/`, falling back to `i` if unindexed) in `this._itemIndices.set(item, detectedItemIndex);`.
4. In `_populateRow(row, values)`:
   - Immediately after confirming `values && typeof values === 'object'`, call `this._autoMinItems.delete(row);`.
   - Update the `<select>` `data-ashlar-value` branch (near lines `348–353`) as specified in §6.1 above (using `RUNTIME_PENDING_VALUE`).
5. In `_ensureMin()` (near lines `479–486`):
   ```js
   AshlarRepeater.prototype._ensureMin = function () {
       const bounds = this._getBounds();
       let safety = bounds.min;
       while (this._getItems().length < bounds.min && safety-- > 0) {
           const added = this.add(null, { focus: false, _silent: true });
           if (!added) break;
           this._autoMinItems.add(added);
       }
   };
   ```
6. Explicit sparse `options.index` support in `AshlarRepeater.prototype.add(values, options)` (navigation hints: line **`559`** and line **`584`**):
   - Locate `const index = this.reindex ? currentCount : this._nextIndex;` (near line **`559`**) and replace with:
     ```js
     const explicitIndex = (!this.reindex && opts.index !== undefined && Number.isInteger(opts.index) && opts.index >= 0)
         ? opts.index
         : null;
     const index = this.reindex ? currentCount : (explicitIndex !== null ? explicitIndex : this._nextIndex);
     ```
   - Locate `this._nextIndex = Math.max(this._nextIndex + 1, index + 1);` (near line **`584`**) and replace with:
     ```js
     this._nextIndex = Math.max(this._nextIndex, index + 1);
     ```
   - **Sparse index guarantee (`reindex=false`):** Restoring `{ 'items[0][label]': 'A', 'items[4][label]': 'B' }` creates **exactly 2 rows** with indices `0` and `4` (NOT 5 rows!) and sets `this._nextIndex = 5`.
7. Bind `ashlar-autosave:prepare-restore` on cached `this._form` (near lines `137–141`) and remove in `destroy()` (near lines `698–701`, along with `input`/`change` `_onDirtyItem` listeners, then `this._form = null;`):
   ```js
   this._onPrepareRestore = function (e) {
       if (!e.detail || !self.templateName || self.templateName.trim() === '') return;
       if (self.dom.hasAttribute('data-ashlar-autosave-exclude') || self.dom.closest('[data-ashlar-autosave-exclude]')) return;

       const draftIndices = extractDraftRowIndices(e.detail.data, self.templateName);
       if (draftIndices.length === 0) return;

       const bounds = self._getBounds();
       const effectiveMax = Number.isFinite(bounds.max) ? bounds.max : MAX_AUTOSAVE_REPEATER_ROWS;

       if (self.reindex) {
           const targetCount = Math.min(effectiveMax, draftIndices[draftIndices.length - 1] + 1);
           while (self._getItems().length < targetCount) {
               const added = self.add(null, { focus: false });
               if (!added) break;
           }
           self._syncControls();
           return;
       }

       // Non-reindexed (monotonic / sparse) mode:
       // Preserve all authored SSR rows AND any coordinator/user-added rows.
       // Only pristine rows created by _ensureMin() may be removed as placeholders
       // when their index is absent from the draft (and kept + draft rows satisfy min).
       const initialItems = self._getItems();
       let keptCount = 0;
       for (let i = 0; i < initialItems.length; i++) {
           if (!self._autoMinItems.has(initialItems[i])) keptCount++;
       }
       if (keptCount + draftIndices.length >= bounds.min) {
           const wanted = new Set(draftIndices);
           for (let i = initialItems.length - 1; i >= 0; i--) {
               const item = initialItems[i];
               if (!self._autoMinItems.has(item)) continue;
               const idx = self._itemIndices.has(item) ? self._itemIndices.get(item) : i;
               if (!wanted.has(idx)) {
                   self.remove(item, { force: true, _silent: true });
               }
           }
       }

       const existingIndices = new Set();
       const remaining = self._getItems();
       for (let i = 0; i < remaining.length; i++) {
           const item = remaining[i];
           existingIndices.add(self._itemIndices.has(item) ? self._itemIndices.get(item) : i);
       }

       for (let i = 0; i < draftIndices.length; i++) {
           if (self._getItems().length >= effectiveMax) break;
           const idx = draftIndices[i];
           if (existingIndices.has(idx)) continue;
           const added = self.add(null, { focus: false, index: idx });
           if (!added) break;
           existingIndices.add(idx);
       }

       self._ensureMin();
       self._syncControls();
   };
   ```
   Bind inside constructor:
   ```js
   this._form = dom.closest('form');
   if (this._form) {
       if (this._form !== dom) this._form.addEventListener('ashlar-fill', this._onFill);
       this._form.addEventListener('ashlar-autosave:prepare-restore', this._onPrepareRestore);
   }
   ```
   Clean up inside `destroy()`:
   ```js
   this.dom.removeEventListener('input', this._onDirtyItem);
   this.dom.removeEventListener('change', this._onDirtyItem);
   if (this._form) {
       if (this._form !== this.dom) this._form.removeEventListener('ashlar-fill', this._onFill);
       this._form.removeEventListener('ashlar-autosave:prepare-restore', this._onPrepareRestore);
   }
   this._form = null;
   ```
   *(Note: if `this._form` was detached before `destroy()`, `this._form` is cached so listener removal still succeeds!)*

---

## 8. Minimal Doc & Catalog Updates Required for Phase 2 CI Gates

Because `npm test` enforces `tests/schemas.test.js:113` and `tests/events-sync.test.js`:
1. Update `docs-mcp/components/core.md` and `components/core/README.md` to document the 4 new `core` exports:
   - `isBootDraining`
   - `afterBoot`
   - `VALIDATION_OUTCOME`
   - `RUNTIME_PENDING_VALUE`
2. Add `ashlar-autosave:prepare-restore` to `### Events API` in:
   - `docs-mcp/components/autosave.md` (`Emits | No | Dispatched after before-restore succeeds and before populateForm so structural form primitives can prepare dynamic controls. | { target: HTMLFormElement, data: Object }`)
   - `docs-mcp/components/repeater.md` (`Listens | No | Expands matching dynamic repeater rows before autosave populates form controls. | { target: HTMLFormElement, data: Object }`)
3. Run `npm run sync:schemas` and `npm run sync:events`.
4. Update the exact count assertions in `tests/events-sync.test.js`:
   - Line `62`: `268` → `269` (new event `ashlar-autosave:prepare-restore`).
   - Line `122`: `327` → `329` (`+1` emit on `autosave`, `+1` listen on `repeater`).

---

## 9. Exact Regression Tests (All 25 Mandatory Scenarios)

### 9.1 Unit Tests (`tests/repeater.test.js` + `tests/phase2-boot-and-forms.test.js`)
- `extractDraftRowIndices`: normal contiguous indices, sparse indices (`items[0]` + `items[4]` → `[0, 4]`), escaped regex chars in prefix (`line.items` / `a+b`), rejects negative (`items[-1]`), rejects leading zeros (`items[01]`), rejects non-numeric (`items[foo]`), rejects unsafe indices (`> 10000`), ignores unrelated keys, handles `null`/arrays/empty prefix.
- `isBootDraining` / `afterBoot`: hold drain, throwing callback exception safety inside `releaseInit()` and `_flushAfterBoot()`, **nested `holdInit()` FIFO preservation** (`A -> holdInit()`, `B` waiting, `C` waiting -> `releaseInit()` -> `B` runs once, then `C` runs once in exact FIFO order, tested for **both** `queueBoot` and `afterBoot`), immediate synchronous execution post-boot.
- `VALIDATION_OUTCOME`: `true`, `false`, absent (`undefined`), shared across separate module scopes via `Symbol.for`.
- `RUNTIME_PENDING_VALUE`: distinguishes runtime pending `data-ashlar-value` from authored attributes, cleared on removal or mismatch.
- `options` with a cancelled reset (no change), repeated reset (single callback via `bindFormReset`), and an async `data-ashlar-value` effect firing after self-removal (no-op).

### 9.2 Headless Chrome Suite (`tests/headless/form-autonomy.mjs` + `tests/headless/ajax.mjs` + unmodified `tests/headless/autosave.mjs`)
Verify **all 25 scenarios**:
1. Initial boot with `defer` library executing before an **artificially delayed `<script type="module">` coordinator** (with **zero** `include` holds): coordinator receives `before-restore`, `prepare-restore`, `restored` (verifying no premature `readyState === 'interactive'` timer fires before `DOMContentLoaded`).
2. Initial boot WITH active `include` holds (`holdInit()` / `releaseInit()` FIFO drain, including nested `A -> holdInit()` leaving `B` and `C` waiting until the next `releaseInit()`): tail-queued coordinator receives `before-restore`, `prepare-restore`, `restored`.
3. Dynamically mounted `<form data-ashlar-autosave>` arriving during active hold or `_bootQueue` drain defers restore until drain completes.
4. Throwing callback inside `_bootQueue` or `afterBoot` logs error without leaving `_bootDraining` / `_bootFlushPending` stuck `true`.
5. Deferred restore aborts if instance was `destroy()`ed, disconnected, superseded by remount, or preceded by user `input`/`change`/`focusout`, `reset`, `submit`, or `[data-ashlar-autosave-clear]` click.
6. Deferred restore runs **at most once** per initialization.
7. Explicit post-boot `window.Ashlar.ashlarAutosave(container)` remount restores **synchronously** (`tests/headless/autosave.mjs:184–246` passes unmodified!).
8. Post-boot SPA `router.navigate(...)` mounting a route template with `[data-ashlar-autosave]` restores **synchronously**.
9. Construction-time requests integration check for `list.js:428`, `chart.js:74`, `options.js:32`, `stat.js:32` vs deferred `table.js:513` bound to `data-coordinator` + `data-store` (both `include`-gated boot and post-boot route mount).
10. **Measure 1:** `_restore()` dispatches synthetic `input`/`change`, while `isRestoring` (`try/finally`) blocks both `_save()` and `inputTimer` scheduling even if a listener throws.
11. **Measure 2:** Pending `inputTimer` cancelled on clear button, valid submit, `form.reset()`, and `destroy()`; never resurrects cleared draft after debounce elapses.
12. **Measure 3a:** `<select data-ashlar-options>` hydrated asynchronously after `autosave` restore selects the restored value once `ashlar-options:set-data` arrives and removes `data-ashlar-value`.
13. **Measure 3b:** Empty initial `ashlar-options:set-data { data: [] }` **and partial non-empty cache snapshot `{ data: [{ id: '1' }, { id: '2' }] }`** do NOT clear pending `data-ashlar-value="42"`; subsequent remote sync `{ data: [{ id: '1' }, { id: '2' }, { id: '42' }] }` resolves and selects `'42'`.
14. **Measure 3c:** Explicit user `change` to another value OR intentional placeholder `""` followed by another `ashlar-options:set-data` preserves the user's choice and never resurrects the old pending value.
15. **Measure 3d:** On a post-boot dynamic mount where `autosave` runs before `options` constructs, `form.reset()` clears runtime pending `data-ashlar-value="42"` (never resurrects it), while a true HTML-authored `data-ashlar-value="cat-2"` still restores on `form.reset()`; `form/src/form.js` `fill()` preserves pending value across synthetic `change`.
16. **Measure 4:** Editing/blurring another field before `<select data-ashlar-options>` hydrates preserves pending select value in `localStorage` without altering public `window.Ashlar.serializeForm(form)` semantics.
17. **Gap 3B Scenario 1:** Validation-blocked submit (native and capture-phase custom error) preserves draft AND flushes any pending debounced `inputTimer` edits before cancelling timer.
18. **Gap 3B Scenarios 2–5:** Valid native submit, valid `ajax` submit, valid `data-coordinator` submit, and submit on a form without `validate` all clear draft and cancel `inputTimer`.
19. **Standalone bundle parity:** Loading `components/validate/validate.js` and `components/autosave/autosave.js` as separate standalone IIFE scripts (without master bundle) properly shares the `SubmitEvent` validation outcome.
20. **AJAX dynamic subtree ordering (`ajax.js:274–278`):** Dynamically inserting `<form><input required data-ashlar-validate><button>Send</button></form>` inside a live `[data-ashlar-ajax]` root blocks `fetch` and `ashlar-ajax:before-start` when invalid, submits via AJAX when valid, and preserves `data-ashlar-data-coordinator-scope` precedence.
21. **Gap 3C cancelled `before-restore`:** `preventDefault()` on `before-restore` does NOT fire `prepare-restore` and causes **zero** repeater DOM mutations.
22. **Gap 3C multi-row restore (`reindex=true` and `reindex=false`):** Expands from `min=1` to 3 rows and populates all fields.
23. **Gap 3C sparse indices (`reindex=false`):** `items[0]` + `items[4]` creates **exactly 2 rows** (indices `0` and `4`, NOT 5 rows) with `_nextIndex === 5`; deleted row `0` with `items[2]` + `items[4]` removes only pristine `_ensureMin()` placeholder row `0` (leaving no phantom blank row `0`); authored SSR rows AND any coordinator/user-added rows present before restore are strictly preserved.
24. **Gap 3C bounds & guards:** Respects `data-ashlar-autosave-exclude`, skips empty `templateName`, enforces `200`-row cap when `max === Infinity`, breaks cleanly when `add()` returns `null` (cancelled `before-add`), and does NOT steal focus (`document.activeElement` unchanged).
25. **Combined End-to-End Scenario:** Cold load composing `include` + `router` + `data-coordinator` + delayed `options` + `repeater` + `validate` + `autosave` + late module coordinator: restores multi-row draft with async `<select data-ashlar-options>` per row, blocks invalid submit while keeping draft, then clears draft on valid `data-coordinator` submit.

---

## 10. Verification Commands & PASS / FAIL Exit Gate

Run from `C:\laragon\www\ln-ashlar`:

```powershell
# 1. Regenerate schemas & event catalogs
npm run sync:schemas
npm run sync:events

# 2. Rebuild master + dev + standalone bundles
node scripts/build.mjs

# 3. Targeted unit tests
node --test tests/autosave.test.js tests/repeater.test.js tests/validate.test.js tests/schemas.test.js tests/events-sync.test.js tests/phase2-boot-and-forms.test.js

# 4. Targeted headless Chrome suites (verify all 9 names appear in summary table!)
node tests/headless/run-all.mjs autosave repeater validate ajax include router coordinator data-coordinator-delivery form-autonomy

# 5. Diff cleanliness check
git -c core.safecrlf=false status --short
```

### Exit Gate Criteria (ALL must PASS before reporting DONE):
- [ ] `sync:schemas` and `sync:events` succeed; `tests/schemas.test.js` and `tests/events-sync.test.js` PASS.
- [ ] All 6 unit test files exit `0` with zero failures.
- [ ] `run-all.mjs` table shows **9/9 passed**, `0 ✗`, `0` timeouts (`tests/headless/autosave.mjs` passed unmodified!).
- [ ] `data-ashlar-filter-options` and `v3.3.0` filter/table diffs untouched.
- [ ] Zero files in `C:\laragon\www\meridian-operations` modified.
- [ ] **Phase 2 session ends with structured PASS / FAIL summary. Do NOT start Phase 3.**
