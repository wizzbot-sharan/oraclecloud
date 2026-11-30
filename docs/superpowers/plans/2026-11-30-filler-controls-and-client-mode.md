Status: DRAFT

# Filler Controls & Dual-Mode Client Fill Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add dynamic 2/3-part `datepicker` support (across `<input>`, `<select>`, and `role="combobox"` parts), `select` with `multiple: true` (`cx-multi-select-input`) support, and `--client <applywizz_id>` `company_email` lookup on `oracle-fill-cli.mjs` while keeping `TEST_EMAIL` override for dummy/field-detection runs.

**Architecture:** `fill-controls.mjs` inspects `field.parts` (or live `input, select` elements inside `.datepicker-row`) to handle 2-part and 3-part datepickers dynamically, routes `field.multiple === true` `select` fields to a dedicated `commitMultiCombo()` helper that toggles and verifies each option, and `oracle-fill-cli.mjs` resolves the login/store email from `TEST_EMAIL` / `ORACLE_TEST_EMAIL` or `--client <applywizz_id>` (`public.client_onboarding_details.company_email`).

**Tech Stack:** Node.js ESM (`.mjs`), Playwright, TypeScript (`tsc --noEmit` JSDoc check), Vitest, ESLint, PostgreSQL (`pg`).

**Spec:** [tasks/004-manual-test-fill.md](../../../tasks/004-manual-test-fill.md), [src/oracle/scan-phase.mjs](../../../src/oracle/scan-phase.mjs), [src/oracle/test-answer-store.mjs](../../../src/oracle/test-answer-store.mjs)

## Global Constraints

- `Status: DRAFT` on line 1 of every markdown file; `STATE.md` keeps pointer on line 1, `Status: DRAFT` on line 2, `<= 60` lines.
- Global submission gate remains locked: `oracle-fill-cli.mjs` and `fill-phase.mjs` must never click `Submit`.
- Zero real client PII, secrets, or OTPs in repo files, fixtures, or logs.
- `TEST_EMAIL` / `ORACLE_TEST_EMAIL` takes precedence over `--client` lookup when explicitly set, preserving dummy/field-detection mode.

## Review Focus

- **2-part vs 3-part `datepicker` with mixed DOM types (`<input>`, `<select>`, `role="combobox"`):** A 2-part datepicker (`month`, `year`) must not fail with `fill_date_parts_missing`, and a 3-part datepicker must still require all 3 parts. Pinned in Task 1.
- **Month-name vs numeric matching in datepicker comboboxes/selects:** Resolver emits `"01"`..`"12"`; live Oracle dropdowns may list `"01"`, `"1"`, `"Jan"`, or `"January"`. Pinned in Task 1.
- **`select` with `multiple: true` (`cx-multi-select-input`) partial/preselected state:** Must select every option in `value: string[]`, avoid toggling off an already-selected target, and verify via `aria-selected="true"`, checked checkbox, or rendered chip text. Pinned in Task 2.
- **Invalid or missing options on `multiple: true` / `datepicker`:** Must throw `fill_invalid_value` or `fill_combobox_uncommitted` rather than silently succeeding. Pinned in Tasks 1 & 2.
- **Dual-mode email resolution in `oracle-fill-cli.mjs`:** `--client <id>` resolves `company_email` (and `last_name` for surname fallback) from `public.client_onboarding_details`, while `TEST_EMAIL` overrides it and missing both throws `missing_test_email`. Pinned in Task 3.

---

### Task 1: Dynamic 2/3-Part `datepicker` Support in `fill-controls.mjs`

**Files:**
- Modify: `src/oracle/fill-controls.mjs:191-210`
- Test: `test/fill-controls.test.ts`

**Interfaces:**
- Consumes: `field.parts?: { label: string, type: string, part?: string, locatorHints?: { selector: string } }[]`, `value: Record<string, string>` (e.g. `{ month: '01', year: '2026' }` or `{ month: '01', day: '15', year: '2026' }`)
- Produces: `fillDatepicker(page, control, field, value)` supporting `<input>`, `<select>`, and `input[role="combobox"]` parts with numeric and month-name matching (`MONTH_NAMES` table).

- [ ] **Step 1: Write the failing tests in `test/fill-controls.test.ts`**

```ts
it('fills 2-part month/year datepicker with combobox month names and select year', async () => { /* ... */ });
it('fills 3-part datepicker with <select> parts and rejects missing expected parts', async () => { /* ... */ });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/fill-controls.test.ts`
Expected: FAIL with `fill_date_parts_missing` / `fill_invalid_value` on 2-part datepicker.

- [ ] **Step 3: Implement dynamic `fillDatepicker` in `src/oracle/fill-controls.mjs`**

Determine expected parts from `field.parts` (or `['month', 'day', 'year']` when absent), validate `value` has all expected parts, locate each part element via `input, select` inside `control`, and dispatch `<select>` (`selectOption`), `input[role="combobox"]` (`commitCombo` with month-name candidates), or `<input>` (`fill` + `inputValue()` check).

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/fill-controls.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/fill-controls.mjs test/fill-controls.test.ts
git commit -m "feat(fill): support dynamic 2-part and 3-part datepicker controls"
```

---

### Task 2: `select` with `multiple: true` (`cx-multi-select-input`) in `fill-controls.mjs`

**Files:**
- Modify: `src/oracle/fill-controls.mjs:168-179`
- Test: `test/fill-controls.test.ts`

**Interfaces:**
- Consumes: `field.type === 'select' && field.multiple === true`, `value: string[]`
- Produces: `commitMultiCombo(page, locator, values)` opening the listbox (`aria-controls` or visible `[role="listbox"]` / `.cx-multi-select__list`), selecting each target option (skipping if already `aria-selected="true"` or checked), closing/blurring, and verifying every target is selected (`aria-selected="true"`, checked input, or rendered chip text).

- [ ] **Step 1: Write the failing tests in `test/fill-controls.test.ts`**

```ts
it('selects and verifies multiple options on cx-multi-select-input combobox', async () => { /* ... */ });
it('rejects missing options or non-array values on multiple: true select', async () => { /* ... */ });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/fill-controls.test.ts`
Expected: FAIL with `fill_invalid_value`.

- [ ] **Step 3: Implement `commitMultiCombo` and wire `field.multiple` branch in `src/oracle/fill-controls.mjs`**

Add `commitMultiCombo(page, locator, values)` and route `case 'select':` to it when `Boolean(field.multiple)` is true.

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/fill-controls.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/fill-controls.mjs test/fill-controls.test.ts
git commit -m "feat(fill): support multiple=true select comboboxes"
```

---

### Task 3: Dual-Mode (`TEST_EMAIL` vs `--client` `company_email`) in `oracle-fill-cli.mjs`

**Files:**
- Modify: `scripts/oracle-fill-cli.mjs:78-107`
- Test: `test/oracle-fill-cli.test.ts`

**Interfaces:**
- Produces: `resolveFillIdentity(args, env, lookupClientFn?)` returning `{ email, surname }` where `env.TEST_EMAIL || env.ORACLE_TEST_EMAIL` overrides `--client <applywizz_id>` DB lookup (`SELECT company_email, last_name FROM public.client_onboarding_details WHERE applywizz_id = $1 LIMIT 1`), throwing `missing_test_email` if neither yields an email.

- [ ] **Step 1: Write the failing tests in `test/oracle-fill-cli.test.ts`**

```ts
it('resolves company_email and last_name via --client when TEST_EMAIL is unset, and lets TEST_EMAIL override', async () => { /* ... */ });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/oracle-fill-cli.test.ts`
Expected: FAIL (`resolveFillIdentity` not exported / `--client` not supported).

- [ ] **Step 3: Implement `resolveFillIdentity` and `--client` support in `scripts/oracle-fill-cli.mjs`**

Export `resolveFillIdentity` for unit testing and call it from `main(args)` so both `TEST_EMAIL` (dummy/field-detection mode) and `--client <applywizz_id>` (`company_email` normal mode) work seamlessly.

- [ ] **Step 4: Run full verification**

Run: `corepack pnpm eslint . && corepack pnpm tsc --noEmit && corepack pnpm vitest run test/fill-controls.test.ts test/fill-phase.test.ts test/oracle-fill-cli.test.ts && corepack pnpm secretlint "**/*" && node scripts/check-docs.mjs`
Expected: All filler tests pass, 0 lint/type/secret/doc errors.

- [ ] **Step 5: Commit**

```bash
git add scripts/oracle-fill-cli.mjs test/oracle-fill-cli.test.ts
git commit -m "feat(fill): support --client company_email lookup alongside TEST_EMAIL mode"
```
