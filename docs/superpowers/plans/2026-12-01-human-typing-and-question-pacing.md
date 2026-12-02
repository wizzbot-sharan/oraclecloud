Status: DRAFT

# Human Typing & Inter-Question Pacing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate Oracle mid-typing caret resets (`nDeva Se` instead of `Deva Sen`) while preserving login-style human-paced typing (`60–140 ms`/char) and adding a `1000 ms` settling gap between each filled question.

**Architecture:** Update `humanType` in `src/oracle/browser-factory.mjs` to focus/click the target once and send each character via `locator.page().keyboard.type(char)` with `60–140 ms` jitter instead of calling `locator.pressSequentially(char)` per character. Add a safety fallback in `writeText` (`src/oracle/fill-controls.mjs`) for plain text inputs if a DOM caret reset still leaves `inputValue() !== value`. Increase the `humanPace` post-question wait in `writeAnswer` (`src/oracle/fill-phase.mjs`) from `350–650 ms` to `1000 ms`.

**Tech Stack:** Node.js >=24 (ESM), Playwright, TypeScript JSDoc check (`tsc --noEmit`), Vitest, ESLint.

**Spec:** Live `job_414` dry-run capture (`d8c1aa12-0b54-44b0-b1fb-2343495387a3.png`) and owner direction on 2026-12-01; project rules in `AGENTS.md` and `docs/TESTING.md`.

## Global Constraints

- Keep `Status: DRAFT` at the top of all new and modified source, test, and plan files (`node scripts/check-docs.mjs` & `node scripts/check-tracked.mjs` must pass).
- Never store real client PII, secrets, OTPs, or raw captures in repo files or tests (`secretlint "**/*"` must pass).
- Keep `humanType` pacing at `60–140 ms`/char by default (matching `login-phase.mjs`).
- Zero `eslint .` or `tsc --noEmit` errors and all `vitest run` suites passing (`corepack pnpm verify`).

## Review Focus

- **Caret reset to index 0 during typing:** When an input's `input` listener or re-render resets `selectionStart`/`selectionEnd` mid-typing, `humanType` + `writeText` must still leave the exact target string in the input (`"Deva Sen"`, never `"nDeva Se"`).
- **Single-focus human typing:** `humanType` must focus/click once before typing characters with `keyboard.type(char)` so Playwright does not re-focus the locator on every character.
- **Comboboxes must not skip keystrokes:** `commitCombo` calls `writeText(locator, value, humanPace)` expecting real keystrokes to trigger autocomplete; the `fill(value)` fallback in `writeText` must only run when `inputValue() !== value` after `humanType` finishes, and must dispatch `'input'` so autocomplete still fires.
- **1-second inter-question gap:** When `humanPace` is `true`, `writeAnswer` in `src/oracle/fill-phase.mjs` must wait `1000 ms` after each filled question before moving to the next question; when `humanPace` is `false` (unit tests), it adds zero delay.
- **Login flow compatibility:** `loginPhase` (`src/oracle/login-phase.mjs`) calls `humanType(emailField, email)` and must continue passing all `17/17` login tests.

---

### Task 1: Single-Focus `humanType` & Caret-Reset Fallback in `writeText`

**Files:**
- Modify: `src/oracle/browser-factory.mjs:177-190`
- Modify: `src/oracle/fill-controls.mjs:12-19`
- Test: `test/fill-controls.test.ts`

**Interfaces:**
- Produces:
  - `humanType(locator, text, options = {})` focuses/clicks once and types via `locator.page().keyboard.type(char)` with `minDelay`–`maxDelay` jitter.
  - `writeText(locator, value, humanPace)` falls back to `locator.fill(value)` + `dispatchEvent('input')` only if `humanType` ends with `inputValue() !== value`.

- [ ] **Step 1: Write the failing test in `test/fill-controls.test.ts`**

Add a test where `#first` has an `input` listener that resets `setSelectionRange(0, 0)` after 4 characters (simulating Oracle's caret reset), and verify `fillControl(page, field('text', '#first'), 'Deva Sen', { humanPace: true })` results in `inputValue() === 'Deva Sen'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/fill-controls.test.ts`
Expected: FAIL (`expected 'nDeva Se' to be 'Deva Sen'`).

- [ ] **Step 3: Update `humanType` in `src/oracle/browser-factory.mjs` and `writeText` in `src/oracle/fill-controls.mjs`**

1. In `src/oracle/browser-factory.mjs`: focus/click `locator` once (`await locator.click().catch(() => locator.focus())`), wait `100–180 ms`, then loop `for (const char of text)` calling `await locator.page().keyboard.type(char, { delay: 0 })` with `minDelay`–`maxDelay` jitter, followed by `await locator.dispatchEvent('input')`.
2. In `src/oracle/fill-controls.mjs`: in `writeText`, if `humanPace` is `true` and `(await locator.inputValue()) !== value`, call `await locator.fill(value)` and `await locator.dispatchEvent('input')`.

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/fill-controls.test.ts test/browser-stealth.test.ts test/oracle-login-phase.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/browser-factory.mjs src/oracle/fill-controls.mjs test/fill-controls.test.ts
git commit -m "fix(oracle): prevent mid-typing caret resets in humanType and writeText"
```

---

### Task 2: 1-Second Inter-Question Pacing & Full Verification

**Files:**
- Modify: `src/oracle/fill-phase.mjs:331-339`

**Interfaces:**
- Produces: `writeAnswer` waits `1000 ms` after each filled control when `humanPace` is `true`.

- [ ] **Step 1: Update `writeAnswer` wait in `src/oracle/fill-phase.mjs`**

Change `await page.waitForTimeout(350 + Math.floor(Math.random() * 300));` to `await page.waitForTimeout(1000);` when `humanPace` is `true`.

- [ ] **Step 2: Run full verification suite**

Run: `corepack pnpm verify`
Expected: `eslint .`, `tsc --noEmit`, all `vitest run` tests, `secretlint "**/*"`, `check-docs.mjs`, and `check-tracked.mjs` exit 0.

- [ ] **Step 3: Commit**

```bash
git add src/oracle/fill-phase.mjs
git commit -m "feat(oracle): add 1s pacing gap between filled questions in humanPace mode"
```
