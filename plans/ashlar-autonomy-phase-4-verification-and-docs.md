# Ashlar Lifecycle & Component Autonomy — Phase 4 (Batch 4 — P1): Docs, Full Verification & Meridian Workaround Audit

> **Target Repository:** `C:\laragon\www\ln-ashlar` (`@livenetworks/ashlar`)
> **Reference Consumer (Read-Only):** `C:\laragon\www\meridian-operations`
> **Parent Specification:** `C:\laragon\www\meridian-operations\plans\ASHLAR-LIFECYCLE-AUTONOMY-PLAN.md` (v2 — Section 5)
> **Executor Model Target:** **Helium** — Execute **strictly Phase 4** in this session and **STOP** with the 8-part consolidated report.
> **Prerequisite:** Phases 1, 2, and 3 completed and passing in `C:\laragon\www\ln-ashlar`.

---

## 1. Mandatory Global Implementation Rules (Enforced in Every Phase)

1. Follow `@livenetworks/ashlar` engineering doctrine, repository conventions, `DOCTRINE.md`, and applicable project instructions. Consult the `ln-ashlar` MCP server (`version: "next"`) whenever verifying component contracts.
2. Keep documentation edits concise, accurate, and aligned strictly with implemented behavior.
3. Preserve all existing unrelated working-tree changes in `C:\laragon\www\ln-ashlar` (including `v3.3.0` `filter`/`table`/`table-coordinator` changes, `releases/v3.3.0.md`, and untracked files). **Never** revert, reset, stash, or discard them.
4. Modify source-of-truth files only. Regenerate built bundles, CSS tokens, schemas, event catalogs, and `llms.txt` / `llms-full.txt` exclusively via repository npm scripts — **never** hand-edit generated bundles or JSON schemas.
5. **Never** modify `data-ashlar-filter-options` (deliberately CSS-only in `scripts/sync-schemas.mjs`).
6. **Never** modify any source, coordinator, HTML partial, SCSS, or test file in `C:\laragon\www\meridian-operations`. Verification there is **strictly read-only** (`npm run build`, `npm test`, `npm run test:headless`).
7. **Never** commit, push, publish, create a release, or bump the `package.json` version.
8. **Never** place `file://` links inside markdown files in `C:\laragon\www\ln-ashlar` (`scripts/check-doc-links.mjs` hard-fails `npm test` on any `file:` URL; use valid repo-relative markdown links or plain backtick paths only).
9. **Semantic Block Replacement & Context Guard:** Line numbers are navigation hints only. Locate every doc section and source anchor by heading/symbol name and surrounding context. If the live content differs unexpectedly, **STOP** and report the discrepancy.

---

## 2. Mandatory Per-Phase Quality Gates (7-Step Protocol)

1. Inspect `git -c core.safecrlf=false status --short` and verify Phases 1, 2, and 3 changes are present.
2. Apply **ONLY** the documentation updates listed in Section 3 below (do NOT reopen functional code unless a verification test fails — if a test fails unexpectedly, STOP and report).
3. Run the full Ashlar synchronization, build, unit test, and targeted headless verification pipeline (Section 4).
4. Explicitly verify **no headless suite was silently skipped** by `run-all.mjs` (compare requested suite names against table rows 1:1).
5. Run read-only cross-repository verification in `C:\laragon\www\meridian-operations` (Section 5).
6. Inspect `git status` in both repositories to confirm zero unintended edits and zero Meridian coordinator modifications.
7. **STOP** and present the **8-part consolidated final report** (Section 7). Do NOT remove any Meridian workarounds in this session.

---

## 3. Exact Documentation Updates in `C:\laragon\www\ln-ashlar`

### 3.1 Lifecycle Precision in Doctrine & Mindset Docs
Update the over-broad claim that lifecycle race conditions are *"physically impossible"* in all 3 places:
1. `DOCTRINE.md` (`lines 62–63`, bullet **"Deterministic DOM vs. Phantom Race Conditions (Zero React/V-DOM Mindset)"**)
2. `docs/architecture/mindset.md` (`line 17`, **"Honest Ledger"** paragraph)
3. `docs-mcp/doctrine/mindset.md` (`line 31`, **"Honest Ledger"** paragraph)

Ensure all 3 clearly distinguish:
- **What IS impossible:** Virtual-DOM render-phase reconciliation gaps. Also note accurately that while W3C DOM events dispatched on a detached node can still propagate within that detached subtree, they never reach live ancestor coordinators attached to `this.dom` or `document` (so speculative null-guards for impossible V-DOM states remain an anti-pattern).
- **What real browser/DOM lifecycle boundaries DO exist in Ashlar and their exact contracts:**
  1. **Physical DOM attachment** vs **component initialization** (central `MutationObserver` microtasks and `[data-ashlar-include]` boot holds).
  2. **Component initialization** vs **coordinator listener registration** (`defer` library bundle executing before `<script type="module">` coordinators and FIFO `_bootQueue` draining — resolved via `isBootDraining()` / `afterBoot()`).
  3. **Synchronous shell mount** vs **asynchronous data hydration** (`options` pending `data-ashlar-value` until `ashlar-options:set-data`; `filter` pending URL/persisted selections across incremental `onSubtreeChange` option arrival; `autosave` two-phase `ashlar-autosave:prepare-restore` structural prep for `repeater`).
  4. **Synchronous DOM detachment** vs **asynchronous `MutationObserver` `destroy()` teardown** (detached controls lose `.form` and `.parentElement` before `destroy()` runs, requiring cached `_form` references and delegated live `form.elements` evaluation).
  5. **Cancelled delayed operations after `destroy()`** (clearing pending `setTimeout` / `requestAnimationFrame` handles and checking `_destroyed` / `isConnected` so torn-down instances never mutate detached DOM or emit stale events).

### 3.2 Component Docs (`README.md`, `docs-mcp/components/*.md`, `docs-guide/components/*.md`)
Keep all 3 tiers consistent (no `file://` links!):

1. **`validate`** *(already updated in Phase 1 refactor; verify in Phase 4 and add Phase 2's `VALIDATION_OUTCOME` note)*:
   - Single shared per-form gate (`WeakMap` with `{ owners, addedNovalidate, submitDetail }` and shared capture-phase `_onSubmit`, `_onReset`, `_onRequestValidate` listeners).
   - Live `form.elements` evaluation (covering `form="id"` controls and excluding detached controls before `MutationObserver` teardown).
   - Single-pass submit sequence: external `ashlar-validate:request-validate` listeners run in any phase before `_collectInvalid`, document-order focus via `compareDocumentOrder`, Scenarios B & C fixed.
   - Conditional `novalidate` ownership (removed when `owners` reaches `0`, only if `validate` added it); author-authored `novalidate` preserved.
   - Add finalized per-`SubmitEvent` validation outcome (`VALIDATION_OUTCOME` symbol) after Phase 2.

2. **`autosave`** (`components/autosave/README.md` lines `62–72, 108–126`; `docs-mcp/components/autosave.md` lines `114–160, 180–215`; `docs-guide/components/autosave.md`):
   - Document `ashlar-autosave:prepare-restore` (`Emits`, non-cancelable, `{ target: HTMLFormElement, data: Object }`) and the 9-step two-phase restore flow (`before-restore` → `prepare-restore` → `populateForm` → synthetic `input`/`change` → `restored`).
   - Document boot-drain deferral during initial page boot / `include` holds vs synchronous post-boot `window.Ashlar.ashlarAutosave(container)` and SPA route mounts.
   - Document `isRestoring` guard (blocking immediate saves and debounce timer scheduling during restore), `inputTimer` cancellation on clear/reset/valid submit/destroy and flush-before-cancel on validation-blocked submit.
   - Document clear-on-valid-submit semantics (preserving draft when `validate` marks `SubmitEvent` `'invalid'`, clearing on valid native, `ajax`, and `data-coordinator` submits).
   - Document pending `<select data-ashlar-options>` draft preservation without changing public `serializeForm`.

3. **`repeater`** (`components/repeater/README.md` lines `118–137`; `docs-mcp/components/repeater.md` lines `140–160`; `docs-guide/components/repeater.md`):
   - Document `ashlar-autosave:prepare-restore` listener on cached `this._form`.
   - Document sparse index restoration (`reindex=false`: creates only present indices and updates `_nextIndex`) vs sequential expansion (`reindex=true`), authored SSR row preservation, `data-ashlar-autosave-exclude` opt-out, non-empty `templateName` requirement, `200`-row finite safety cap when `max === Infinity`, and no focus steal.

4. **`options`** (`components/options/README.md`; `docs-mcp/components/options.md`; `docs-guide/components/options.md`):
   - Document `data-ashlar-value` attribute contract and pending selection lifecycle across async `ashlar-options:set-data` hydration (including empty initial array preservation), explicit user `change` (including intentional empty placeholder `""`), synthetic fill/restore `change`, `form.reset()`, and `destroy()`.

5. **`filter`** (`components/filter/README.md`; `docs-mcp/components/filter.md`; `docs-guide/components/filter.md`):
   - Document async checkbox option hydration via `onSubtreeChange` preserving unresolved `data-ashlar-hash`, `data-ashlar-query`, and `data-ashlar-persist` selections across incremental DOM mutations without premature URL/storage clearing or false active-indicator lighting (via `persist.shouldPersist`), including the non-destructive boundary for unmatched values.

6. **`core` & `persist`** (`components/core/README.md`; `docs-mcp/components/core.md`; `docs-guide/components/core.md`; `components/persist/README.md`):
   - `bindFormReset`, `compareDocumentOrder`, and the extended 2-Consumer Lifting Rule (*Shared Infrastructure, Minimal Component Responsibility*) are already documented from the Phase 1 refactor — verify them in Phase 4.
   - Add documentation for Phase 2/3 additions: `isBootDraining`, `afterBoot`, `VALIDATION_OUTCOME`, `RUNTIME_PENDING_VALUE`, and internal `persist.shouldPersist`.

---

## 4. Full Ashlar Synchronization, Build & Verification Pipeline

Run sequentially from `C:\laragon\www\ln-ashlar` (every command must exit `0`):

```powershell
# 1. Synchronize schemas & event catalogs
npm run sync:schemas
npm run sync:events

# 2. Full dist build (schemas, events, css-tokens, changelog, llms, master/dev/standalone bundles, tailwind)
npm run build:dist

# 3. Full unit test suite + doc-link check + all sync checks
npm test

# 4. Verified targeted + new headless Chrome suites
# NOTE: tests/headless/slug.mjs is excluded because baseline run confirmed 2 pre-existing
# stale assertions unrelated to Batches 1–4 (pristine reset & fill mirror order);
# slug teardown/reset timers are verified via tests/slug.test.js and
# tests/headless/lifecycle-teardown.mjs.
npm run test:headless -- validate localization editor forms picklist autosave repeater filter table-filter table table-seed persist spa store-usecase include router ajax coordinator data-coordinator-delivery lifecycle-teardown form-autonomy filter-async
```

### Mandatory Silent-Skip Check on `run-all.mjs`
`tests/headless/run-all.mjs` silently filters out unknown names (`names.filter(n => only.includes(n))` — note that `number.mjs` and `data-coordinator.mjs` do NOT exist!). Count and verify **all 22 requested suites** appear explicitly in the output table:
- `ajax`
- `autosave`
- `coordinator`
- `data-coordinator-delivery`
- `editor`
- `filter`
- `filter-async`
- `form-autonomy`
- `forms`
- `include`
- `lifecycle-teardown`
- `localization`
- `persist`
- `picklist`
- `repeater`
- `router`
- `spa`
- `store-usecase`
- `table`
- `table-filter`
- `table-seed`
- `validate`

Require: **`22/22 passed`** (or clearly distinguish any pre-existing baseline failures in `editor`, `forms`, `localization` confirmed in Phase 1), every row has `✓ > 0`, and zero timeouts.

---

## 5. Cross-Repository Read-Only Verification in `C:\laragon\www\meridian-operations`

**STRICT CONSTRAINT:** Do **NOT** edit any tracked source, coordinator, HTML partial, SCSS, or test file in `C:\laragon\www\meridian-operations`! (`npm run build` is explicitly permitted solely to regenerate gitignored `dist/` — compiling `dist/app.css` and copying fresh `../ln-ashlar/dist/ashlar*` bundles.)

Run sequentially from `C:\laragon\www\meridian-operations`:

```powershell
# 1. Rebuild Meridian (regenerates gitignored dist/ from freshly built ../ln-ashlar/dist)
npm run build

# 2. Verify Meridian's copied ashlar.iife.js matches freshly built ln-ashlar byte-for-byte
(Get-FileHash "C:\laragon\www\meridian-operations\dist\ashlar.iife.js").Hash -eq (Get-FileHash "C:\laragon\www\ln-ashlar\dist\ashlar.iife.js").Hash

# 3. Unit tests
npm test

# 4. Full headless suite (phases 2–5 against isolated 127.0.0.1 servers)
npm run test:headless

# 5. Confirm zero tracked Meridian source/coordinator edits
git status --short
```

Require step 2 to print `True` and step 5 to show zero modified tracked files.

---

## 6. Reference Meridian Workaround Classification Table (Audit Only — DO NOT Modify Meridian)

Include and verify against the live Meridian source files when writing the Phase 4 report:

### Category A — Removal Candidates Pending Isolated Verification and Explicit User Approval
*(Passing Meridian tests while these workarounds are still active proves backward compatibility, NOT redundancy in isolation. Each candidate requires isolated verification after approval before removal.)*

| File & Line Range | Workaround | Replaced By |
|---|---|---|
| `coordinators/orders-coordinator.js:71, 105–116, 268, 685–748, 832–842` | Module-scope `pendingAutosave` capture listener, `_applyAutosaveDraft()`, and `REPEATER_KEY_RE` | Batch 2 Gap 2B (`afterBoot` deferral) + Gap 3C (`ashlar-autosave:prepare-restore`) |
| `coordinators/orders-coordinator.js:299–354` | Manual `REPEATER_KEY_RE` row-expansion loop, `_restoringSnapshot` re-save in `before-restore`/`restored`, and manual `data-ashlar-value` re-stamping | Batch 2 Gap 3C + Gap 3A Measures 1–4 *(retain `route.isEdit` cancel, `delete id/_method`, `data-meridian-last-product-id`, `_recomputeSummary`)* |
| `coordinators/orders-coordinator.js:142–148, 278` & `coordinators/products-coordinator.js:109–113, 176–184, 236, 397` | `clearSelectValues()` helper and manual `change`/`reset` `data-ashlar-value` syncing | Batch 2 Gap 3A Measure 3 (`options.js` + conditional `populateForm` / runtime marker) |
| `coordinators/products-coordinator.js:197–210` | Manual `serializeForm` draft re-save on `validate`-blocked submit | Batch 2 Gap 3B-i finalized `SubmitEvent` outcome *(see Category C2 for `!rel.isLoaded` readiness rejection)* |
| `coordinators/orders-coordinator.js:99–103, 629–641, 1151–1164`, `coordinators/products-coordinator.js:79–83, 435–447, 457–470`, `coordinators/customers-coordinator.js:183–187, 195–200` | `bootCustomerValues`, `bootCategoryValues`, manual `data-ashlar-filter-values` / `hashSet` repair, and placeholder checkbox pre-seeding inside `Meridian*Directory` | Batch 3 Gap 4 Option 4A in `filter.js` + `persist.shouldPersist` *(see Category C1 for deleted-ID pruning)* |

### Category B — Must Remain (Legitimate Application / Domain Responsibilities)
| File & Line Range | Responsibility | Why It Must Stay |
|---|---|---|
| `coordinators/orders-coordinator.js:454–474, 585–592, 1037–1064` | `_preserveNewDraft()` on **post-validation business/readiness rejections** | `autosave` clears on valid submit per Option 3B-i contract; domain-level rejections after validation remain app-owned |
| `coordinators/customers-coordinator.js:195–204`, `products-coordinator.js:457–481`, `orders-coordinator.js:1151–1188` | `Meridian*Directory` & `MeridianOrderEditor` lifecycle markers | Dispatch `directory-ready` / `editor-ready` so coordinators populate dynamic filter options from stores (`filter` never reads stores directly) |
| `coordinators/orders-coordinator.js:226–235, 895–922` | `Active`-only product filtering with legacy `savedProductId` & historical `unit_price` preservation | Core domain invariant on Order Edit |
| `coordinators/customers-coordinator.js:55–68`, `products-coordinator.js:149–165`, `orders-coordinator.js:299–309, 356–362` | Shared Create/Edit `<form>` cancelling `before-restore` & clearing `saved` drafts in Edit mode | App policy for reused Create/Edit modal & route forms |
| `coordinators/customers-coordinator.js:118–123`, `products-coordinator.js:296–308`, `orders-coordinator.js:519–531` | Cold-load scoped detail/related `request-data` re-dispatch | `list.js:428` intentionally remains synchronous |

### Category C — Needs Explicit Decision Before Removal
| ID | File & Line Range | Decision Needed |
|---|---|---|
| **C1** | `coordinators/orders-coordinator.js:634–641`, `coordinators/products-coordinator.js:440–447` | **Deleted-record ID pruning** from hashed dynamic filters: `filter` Option 4A preserves unmatched pending values non-destructively (no public option-load-complete contract). Domain-level pruning after store hydration stays app-owned unless a new readiness contract is approved. |
| **C2** | `coordinators/products-coordinator.js:186–210` | **Pre-validation `!rel.isLoaded(...)` readiness rejection** draft preservation: keep a narrow readiness-only draft guard (like `_preserveNewDraft`) or route readiness checks through `ashlar-validate:request-validate`. |

---

## 7. Mandatory 8-Part Consolidated Final Report Template

Helium MUST end Phase 4 with a report containing all 8 numbered sections below:

1. **Executive PASS / FAIL Summary** — Status of Batches 1–4 in `ln-ashlar` and read-only cross-repo verification in `meridian-operations`.
2. **Source Files Modified Across Batches 1–4** — Grouped by component/area, clearly distinguishing autonomy changes from preserved `v3.3.0` working-tree diffs.
3. **Public & Internal Contracts Added or Refined** — `bindFormReset`, `compareDocumentOrder`, `VALIDATION_OUTCOME`, `RUNTIME_PENDING_VALUE`, `isBootDraining`, `afterBoot`, `persist.shouldPersist`, `ashlar-autosave:prepare-restore`, `options` `data-ashlar-value`, `validate` `novalidate` ownership & single-pass capture gate, `filter` async pending reconciliation.
4. **Documentation & Generated Artifacts Synchronized** — `DOCTRINE.md`, `docs/architecture/mindset.md`, `docs-mcp/doctrine/mindset.md`, component `README.md` / `docs-mcp` / `docs-guide`, schemas, event catalogs, `llms.txt`, master/dev/standalone bundles.
5. **Ashlar Unit & Headless Test Matrix** — Exact commands executed, total unit test count, and verified per-suite headless table confirming **20/20** suites executed with zero silent skips and zero failures (plus explicit note on pre-existing stale `tests/headless/slug.mjs`).
6. **Meridian Operations Cross-Repository Verification Results** — `npm run build`, SHA-256 hash match check, `npm test`, `npm run test:headless` output summary, and `git status --short` confirming zero tracked Meridian edits.
7. **Meridian Workaround Classification (Categories A / B / C)** — Full table from Section 6, explicitly marked *awaiting user approval before any Meridian cleanup session*.
8. **Remaining Open Questions / Follow-Up Backlog** — Category C1 / C2 decisions plus the out-of-scope audit backlog from v2 §2.2 (unguarded deferred timers in `components/search/src/search.js:247`, `components/tabs/src/tabs.js:174`, `components/scroll/src/scroll.js:113`, and `components/dropdown/src/dropdown.js:118`).
