Status: DRAFT

# ZIP Combobox Disambiguation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Disambiguate duplicate/variant ZIP Code dropdown suggestions in Oracle `cx-select` comboboxes (e.g. `"75070, Mc Kinney, Collin, TX"` vs `"75070, McKinney, Collin, TX"`) using the section's City/State answers and normalized-place fallback.

**Architecture:** Extend `commitCombo` and `fillControl` in `src/oracle/fill-controls.mjs` to accept `hints?: { cityHint?: string, stateHint?: string }`. When multiple options match a typed value, narrow by `cityHint` / `stateHint` first, and for 5-digit ZIP codes where remaining options represent the same normalized place (whitespace-insensitive), select the first match instead of throwing `fill_combobox_uncommitted`. Pass `cityHint` and `stateHint` from `baseActions` in `src/oracle/fill-phase.mjs` when filling `postalCode` (`rank === 3`).

**Tech Stack:** Node.js >=24 (ESM), Playwright, TypeScript JSDoc check (`tsc --noEmit`), Vitest, ESLint.

**Spec:** Live `job_414` (`fa-exew-saasfaprod1|12178`) dry-run screenshot and owner decision (Option A) on 2026-12-01; project rules in `AGENTS.md` and `docs/TESTING.md`.

## Global Constraints

- Keep `Status: DRAFT` at the top of all new and modified source, test, and plan files (`node scripts/check-docs.mjs` & `node scripts/check-tracked.mjs` must pass).
- Never store real client PII, secrets, OTPs, or raw captures in repo files or tests (`secretlint "**/*"` must pass).
- Non-ZIP comboboxes with multiple ambiguous matches must continue to throw `fill_combobox_uncommitted`.
- Zero `eslint .` or `tsc --noEmit` errors and all `vitest run` suites passing (`corepack pnpm verify`).

## Review Focus

- **Spaced vs unspaced city variants (`"Mc Kinney"` vs `"McKinney"`):** When `cityHint` is `"McKinney"`, `commitCombo` must prefer `"75070, McKinney, Collin, TX"` over `"75070, Mc Kinney, Collin, TX"` and commit cleanly.
- **Duplicate ZIP options with no `cityHint`:** When `75070` returns `"75070, Mc Kinney, Collin, TX"` and `"75070, McKinney, Collin, TX"` without any `cityHint`, normalized-place equivalence (`replace(/\s+/g, '')`) must treat them as the same place and pick the first match rather than failing.
- **Genuinely different cities/states sharing a ZIP:** When a 5-digit ZIP returns two genuinely different places (e.g. `"00000, Alpha, TX"` vs `"00000, Beta, OK"`) and no `cityHint`/`stateHint` narrows it, `commitCombo` must still throw `fill_combobox_uncommitted` rather than guessing blindly.
- **Non-ZIP comboboxes remain strict:** Non-ZIP comboboxes with multiple matches must still throw `fill_combobox_uncommitted`.
- **End-to-end `fill-phase.mjs` wiring:** `dryRunFillCurrentSection` must extract `cityHint` (`rank === 4`) and `stateHint` (`rank === 6`) from `baseActions` and pass them when writing `postalCode` (`rank === 3`).

---

### Task 1: Add `hints` Disambiguation & Normalized ZIP Fallback to `commitCombo`

**Files:**
- Modify: `src/oracle/fill-controls.mjs:212-255,390-405`
- Test: `test/fill-controls.test.ts`

**Interfaces:**
- Consumes: `US_STATE_ABBR` (existing in `src/oracle/fill-controls.mjs`).
- Produces: `fillControl(page, field, value, { resolveFile?, scope?, humanPace?, hints?: { cityHint?: string, stateHint?: string } })` forwarding `options.hints` to `commitCombo`.

- [ ] **Step 1: Write failing tests in `test/fill-controls.test.ts`**

Add tests for:
1. `75070` with `"75070, Mc Kinney, Collin, TX"` and `"75070, McKinney, Collin, TX"` + `hints: { cityHint: 'McKinney', stateHint: 'TX' }` picks `"75070, McKinney, Collin, TX"`.
2. `75070` with the same two spaced/unspaced variants and NO `hints` picks the first match (`"75070, Mc Kinney, Collin, TX"`).
3. `00000` with `"00000, Alpha, TX"` and `"00000, Beta, OK"` and NO `hints` still throws `'fill_combobox_uncommitted'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/fill-controls.test.ts`
Expected: FAIL (`fill_combobox_uncommitted` on tests 1 and 2).

- [ ] **Step 3: Implement `hints` narrowing and normalized-ZIP fallback in `src/oracle/fill-controls.mjs`**

Update `commitCombo` (`src/oracle/fill-controls.mjs:213-255`) to accept `hints = {}` (with `cityHint` and `stateHint`), filter `matches` by `cityHint` / `stateHint` when `matches.length > 1`, and for `/^\d{5}$/.test(firstToken)` when all remaining `matches` normalize to the same space-stripped lowercase string, pick `matches[0]`. Forward `options.hints` in `fillControl` (`case 'select'`).

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/fill-controls.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/fill-controls.mjs test/fill-controls.test.ts
git commit -m "fix(oracle): disambiguate ZIP combobox options with city/state hints"
```

---

### Task 2: Pass `cityHint` and `stateHint` from `dryRunFillCurrentSection` & Verify

**Files:**
- Modify: `src/oracle/fill-phase.mjs:330-375`
- Test: `test/fill-phase.test.ts`

**Interfaces:**
- Consumes: `hints` option on `fillControl` from `src/oracle/fill-controls.mjs`.
- Produces: `dryRunFillCurrentSection` passes `{ cityHint, stateHint }` when writing `postalCode` (`rank === 3`).

- [ ] **Step 1: Write failing test in `test/fill-phase.test.ts`**

Add a test where `s1` has `postalCode` (`"75070"`), `city` (`"McKinney, TX"`), and `region2` (`"TX"`), and typing `"75070"` opens both `"75070, Mc Kinney, Collin, TX"` and `"75070, McKinney, Collin, TX"`. Assert `dryRunFillCurrentSection` commits `"75070, McKinney, Collin, TX"` and completes cleanly.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/fill-phase.test.ts`
Expected: FAIL (`fill_combobox_uncommitted`).

- [ ] **Step 3: Pass `cityHint` and `stateHint` for `rank === 3` in `src/oracle/fill-phase.mjs`**

Before the `baseActions` loop, compute `cityHint` from the `rank === 4` action (`firstToken` before `,`) and `stateHint` from the `rank === 6` action. When `rank === 3`, pass `{ ...options, hints: { cityHint, stateHint } }` to `writeAnswer(action.field, action, ...)`.

- [ ] **Step 4: Run full verification suite**

Run: `corepack pnpm verify`
Expected: `eslint .`, `tsc --noEmit`, all `vitest run` tests, `secretlint "**/*"`, `check-docs.mjs`, and `check-tracked.mjs` exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/fill-phase.mjs test/fill-phase.test.ts
git commit -m "fix(oracle): pass city and state hints when filling ZIP comboboxes"
```
