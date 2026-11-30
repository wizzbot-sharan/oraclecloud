Status: DRAFT

# Human-Paced & Reliable Repeatable Form Filling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make live Oracle form filling (especially `s3` Experience/Education repeatables) reliable and human-paced by adding `humanType`/`humanClick` support in `fill-controls.mjs`, deduplicating repeater pre-flight probes, writing non-datepicker fields before datepickers inside repeatables, removing scroll-triggering `scrollIntoViewIfNeeded()` from datepicker comboboxes, and reducing post-`Next` section wait to `5000ms`.

**Architecture:** `fill-controls.mjs` accepts `{ humanPace?: boolean }` (false by default for fast synthetic tests, true in live `oracle-fill-cli.mjs`) to use `humanType` (`60-140ms`/char) and `humanClick`, while `fillDatepicker` avoids `window` scrolling and waits for visible listbox overlays to close between parts. `fill-phase.mjs` probes each unique `group.key` once (instead of 2x per `entryKey`), sorts repeatable writes so text/select/checkbox fields precede datepickers, and pauses `350-650ms` between fields when `humanPace` is true. `oracle-fill-cli.mjs` keeps `20000ms` initial hydration after login and uses `sectionWaitMs: 5000` after `Next`.

**Tech Stack:** Node.js ESM (`.mjs`), Playwright, TypeScript (`tsc --noEmit` JSDoc check), Vitest, ESLint.

**Spec:** [tasks/004-manual-test-fill.md](../../../tasks/004-manual-test-fill.md), [src/oracle/browser-factory.mjs](../../../src/oracle/browser-factory.mjs)

## Global Constraints

- `Status: DRAFT` on line 1 of every markdown file; `STATE.md` keeps pointer on line 1, `Status: DRAFT` on line 2, `<= 60` lines.
- Global submission gate remains locked: never click `Submit`.
- Keep `humanPace` off (`false`) by default in unit-tested functions (`fillControl`, `dryRunFillCurrentSection`, `runDryRunOnPage`) so synthetic tests stay fast, and enable `humanPace: true` in `oracle-fill-cli.mjs` `main()`.
- Never call `el.scrollIntoViewIfNeeded()` on `cx-select` datepicker inputs/options (Oracle's global scroll handler detaches open listboxes).

## Review Focus

- **Clearing pre-filled values before `humanType`:** `humanType()` appends via `pressSequentially`; `fillControl` must clear existing text (`fill('')`) first so resumed drafts don't concatenate old + new text. Pinned in Task 1.
- **Datepicker overlay race without `window` scroll:** `fillDatepicker()` must not call `el.scrollIntoViewIfNeeded()`, and must wait for any open `[role="listbox"]:visible, .cx-select__list:visible` to hide before clicking the next part. Pinned in Task 1.
- **Repeatable write ordering (`Employer Name *` before `Start Date` / `End Date`):** `inspectOpenedRepeater()` must order non-`datepicker` writes before `datepicker` writes so blur validation does not shift the form mid-fill. Pinned in Task 2.
- **Single pre-flight probe per repeatable `group.key`:** Opening/cancelling once per unique group (instead of 2x per `entryKey`) must still catch changed repeaters before base writes while minimizing `"Unna..."` ghost cards. Pinned in Task 2.
- **Post-login `20000ms` vs post-`Next` `5000ms` hydration wait:** `oracle-fill-cli.mjs` `main()` keeps `20000ms` after login and passes `{ sectionWaitMs: 5000, humanPace: true }` to `runDryRunOnPage()`. Pinned in Task 3.

---

### Task 1: Human Pacing & Overlay-Safe Datepicker in `fill-controls.mjs`

**Files:**
- Modify: `src/oracle/fill-controls.mjs:1-178,260-393`
- Test: `test/fill-controls.test.ts`

**Interfaces:**
- Consumes: `humanType`, `humanClick` from `./browser-factory.mjs`
- Produces: `fillControl(page, field, value, options)` supporting `options.humanPace?: boolean` (clearing input before `humanType`, using `humanClick` on buttons/radios/labels/combos, and waiting for visible `[role="listbox"], .cx-select__list` overlays to close between datepicker parts without calling `el.scrollIntoViewIfNeeded()`).

- [ ] **Step 1: Write the failing test in `test/fill-controls.test.ts`**

```ts
it('replaces existing text with humanType when humanPace is true and fills datepicker without scrollIntoView', async () => {
  await page.setContent('<input id="txt" type="text" value="OldValue"><button id="btn" type="button">OK</button>');
  await fillControl(page, { type: 'text', locatorHints: { selector: '#txt' } }, 'NewValue', { humanPace: true });
  expect(await page.locator('#txt').inputValue()).toBe('NewValue');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/fill-controls.test.ts`
Expected: FAIL (`humanPace` ignored / or if `humanType` didn't clear, `'OldValueNewValue'`).

- [ ] **Step 3: Wire `humanPace`, `humanType`, `humanClick`, and overlay-close wait in `src/oracle/fill-controls.mjs`**

Import `humanType` and `humanClick` from `./browser-factory.mjs`. Remove `await el.scrollIntoViewIfNeeded().catch(() => {});` from `fillDatepicker()`, wait for any visible `[role="listbox"], .cx-select__list` to become hidden before clicking the next datepicker part, and when `options.humanPace` is `true`, clear + call `humanType()` on text/textarea/phone-number/searchable-combo inputs and `humanClick()` on clickable controls.

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/fill-controls.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/fill-controls.mjs test/fill-controls.test.ts
git commit -m "feat(fill): add humanPace typing/clicks and overlay-safe datepicker handling"
```

---

### Task 2: Single-Probe-Per-Group & Write Reordering in `fill-phase.mjs`

**Files:**
- Modify: `src/oracle/fill-phase.mjs:48-55,187-295`
- Test: `test/fill-phase.test.ts`

**Interfaces:**
- Consumes: `fillControl` with `humanPace` from `./fill-controls.mjs`, `humanClick` from `./browser-factory.mjs`
- Produces: `dryRunFillCurrentSection(page, reviewedSection, approvedAnswers, options)` probing once per unique `group.key`, sorting repeatable `opened.writes` so non-`datepicker` fields run before `datepicker` fields, and pausing `350-650ms` between writes when `options.humanPace` is `true`.

- [ ] **Step 1: Write the failing tests in `test/fill-phase.test.ts`**

```ts
it('probes each repeatable group once and writes non-datepicker fields before datepickers', async () => {
  // Verify trigger click count for 2 entries in 1 group is 3 (1 preflight + 2 writes, not 4+2=6)
  // Verify write order records Employer Name before Start Date even when Start Date is first in subFields
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/fill-phase.test.ts`
Expected: FAIL (trigger clicked `6` times instead of `3`, `Start Date` written before `Employer Name`).

- [ ] **Step 3: Implement single-group preflight, write sorting, and `humanPace` in `src/oracle/fill-phase.mjs`**

Deduplicate preflight probing by `group.key` (one probe loop instead of two per-entry loops), sort `opened.writes` with `(a.field.type === 'datepicker' ? 1 : 0) - (b.field.type === 'datepicker' ? 1 : 0)`, and pass `humanPace` + jittered `350-650ms` pause when `options.humanPace` is `true`.

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/fill-phase.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/fill-phase.mjs test/fill-phase.test.ts
git commit -m "feat(fill): deduplicate repeater preflight and write text fields before datepickers"
```

---

### Task 3: `5000ms` Post-`Next` Wait & `humanPace: true` in `oracle-fill-cli.mjs`

**Files:**
- Modify: `scripts/oracle-fill-cli.mjs:14-36,120-145`
- Test: `test/oracle-fill-cli.test.ts`

**Interfaces:**
- Produces: `runDryRunOnPage(page, scanMap, answerSet, store, options)` accepting `options.humanPace?: boolean` and forwarding it to `dryRunFillCurrentSection`; `main()` passing `{ sectionWaitMs: 5000, humanPace: true }` while keeping `20000ms` initial post-login wait.

- [ ] **Step 1: Write the failing test in `test/oracle-fill-cli.test.ts`**

```ts
it('forwards humanPace option to dryRunFillCurrentSection and uses 5s post-Next wait in live CLI', async () => { /* ... */ });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/oracle-fill-cli.test.ts`
Expected: FAIL or missing `humanPace` forwarding.

- [ ] **Step 3: Update `runDryRunOnPage` and `main` in `scripts/oracle-fill-cli.mjs`**

Forward `humanPace: Boolean(options.humanPace)` to `dryRunFillCurrentSection`, use `humanClick` on `Next` when `options.humanPace` is true, and pass `{ sectionWaitMs: 5000, humanPace: true }` in `main()`.

- [ ] **Step 4: Run full verification**

Run: `corepack pnpm eslint . && corepack pnpm tsc --noEmit && corepack pnpm vitest run test/fill-controls.test.ts test/fill-phase.test.ts test/oracle-fill-cli.test.ts && corepack pnpm secretlint "**/*" && node scripts/check-docs.mjs`
Expected: All filler tests pass, 0 lint/type/secret/doc errors.

- [ ] **Step 5: Commit**

```bash
git add scripts/oracle-fill-cli.mjs test/oracle-fill-cli.test.ts
git commit -m "feat(fill): enable humanPace and 5s post-Next hydration wait in live CLI"
```
