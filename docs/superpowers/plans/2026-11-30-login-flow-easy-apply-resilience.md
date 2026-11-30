Status: DRAFT

# Login Flow & Easy-Apply Resilience Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Oracle Recruiting Cloud login (`loginPhase`) work across both standard `/apply/` and `/easy-apply/` flows, any email label phrasing (`"What's your email?"` or `"Email Address"`), chevron-only `Next` buttons, and `"Decline"`/`"Accept"` cookie dialogs while strictly skipping `#honey-pot-1`.

**Architecture:** Update URL matchers, email-field resolution, `Next`-button targeting, and cookie dismissal in `src/oracle/login-phase.mjs` using small exported helpers so Playwright synthetic DOM tests in `test/oracle-login-phase.test.ts` pin every live-observed DOM variant without duplicating locator logic.

**Tech Stack:** Node.js >=24 (ESM), Playwright, TypeScript JSDoc check (`tsc --noEmit`), Vitest, ESLint.

**Spec:** Live DOM audit of `job_416` (`emvo-4790`, `/easy-apply/email`) and `job_415` (`fa-evmr-saasfaprod1-42147`, `/apply/email`) captured via Playwright MCP on 2026-11-30; project rules in `AGENTS.md` and `docs/TESTING.md`.

## Global Constraints

- Keep `Status: DRAFT` at the top of modified source/test/doc files (`node scripts/check-docs.mjs` & `node scripts/check-tracked.mjs` must pass).
- Never store real client PII, secrets, OTPs, or raw captures in repo files or tests (`secretlint "**/*"` must pass).
- Never interact with `#honey-pot-1` (`name="honey-pot"`); leave all honeypot inputs untouched.
- Zero `eslint .` or `tsc --noEmit` errors and all `vitest run` suites passing (`corepack pnpm verify`).

## Review Focus

- **Visible honeypot input (`#honey-pot-1`):** Both `job_415` and `job_416` render `<input type="text" id="honey-pot-1" name="honey-pot">` visibly alongside `#primary-email-0`; `findEmailField(page)` must resolve `#primary-email-0` only and never type into `#honey-pot-1`.
- **Custom email label wording (`"What's your email?"`):** `job_416` omits `"Email Address"` and labels `input#primary-email-0` as `"What's your email?"`; `findEmailField(page)` must match by `name="primary-email"` / `type="email"` / `/email/i` so `loginPhase` never stalls waiting for `'Email Address'`.
- **`/easy-apply/` URL paths:** `job_416` navigates to `/easy-apply/email`; `isEmailPage`, `isApplicationSection`, and `waitForState` must treat `/easy-apply/email` and `/easy-apply/section/1` identically to `/apply/email` and `/apply/section/1`.
- **Chevron-only `Next` vs `Cancel` sharing pagination classes:** `job_415` renders both `Cancel` and `Next` with `.apply-flow-pagination__button`, while `job_416` renders an icon-only `Next` with `text=""` and `aria-label="Next"`; `clickNext(page)` must select `Next` and never `Cancel`.
- **Short `"Decline"` / `"Accept"` cookie banners:** `job_415` renders a `"Cookie Consent Message"` dialog with `"Accept"` and `"Decline"` (without `"All"` or `"Cookies"`); `dismissCookieBanner(page)` must click `"Decline"` before `"Accept"` so `dismissPreEmailModal` does not throw `unknown_modal`.

---

### Task 1: Support `/easy-apply/` paths in URL & state helpers

**Files:**
- Modify: `src/oracle/login-phase.mjs:14-23,115-117`
- Test: `test/oracle-login-phase.test.ts:57-67`

**Interfaces:**
- Produces:
  - `isApplicationSection(url: string): boolean`
  - `isEmailPage(url: string): boolean`

- [ ] **Step 1: Write failing unit tests for `/easy-apply/` paths**

Add assertions to `test/oracle-login-phase.test.ts`:
```ts
it('recognizes /easy-apply/section/1 and /easy-apply/email paths', () => {
  expect(isApplicationSection('https://example.test/job/4790/easy-apply/section/1')).toBe(true);
  expect(isApplicationSection('https://example.test/job/4790/easy-apply/email')).toBe(false);
  expect(isEmailPage('https://example.test/job/4790/easy-apply/email')).toBe(true);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/oracle-login-phase.test.ts`
Expected: FAIL (`expected false to be true` for `/easy-apply/section/1` and `/easy-apply/email`).

- [ ] **Step 3: Implement `/easy-apply/` regex matching in `src/oracle/login-phase.mjs`**

Update `isApplicationSection(url)` and `isEmailPage(url)` to match `/(?:^|\/)(?:easy-)?apply\/section\/1$/` and `/(?:^|\/)(?:easy-)?apply\/email$/` on `new globalThis.URL(url).pathname`, and replace `!page.url().includes('/apply/email')` in `waitForState` (line 116) with `!isEmailPage(page.url())`.

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/oracle-login-phase.test.ts`
Expected: PASS

---

### Task 2: Locate `#primary-email-0` dynamically and skip `#honey-pot-1`

**Files:**
- Modify: `src/oracle/login-phase.mjs:317-330`
- Test: `test/oracle-login-phase.test.ts`

**Interfaces:**
- Produces:
  - `findEmailField(page: Page): import('playwright').Locator`

- [ ] **Step 1: Write failing Playwright DOM tests for custom email label & visible honeypot**

Add a `describe('email field locator')` block in `test/oracle-login-phase.test.ts` using Playwright `chromium.launch()` + `page.setContent(...)` with:
1. `<label for="primary-email-0">What's your email?</label><input type="email" id="primary-email-0" name="primary-email"><label for="honey-pot-1">honeypot</label><input type="text" id="honey-pot-1" name="honey-pot">` -> assert `findEmailField(page)` resolves `#primary-email-0`, fills it, and `#honey-pot-1` remains `""`.
2. Standard `<label for="primary-email-0">Email Address</label><input type="email" id="primary-email-0" name="primary-email">` -> assert `findEmailField(page)` resolves `#primary-email-0`.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/oracle-login-phase.test.ts`
Expected: FAIL (`findEmailField is not exported`).

- [ ] **Step 3: Export and wire `findEmailField(page)` in `src/oracle/login-phase.mjs`**

Export `findEmailField(page)` returning:
`page.locator('input[type="email"][name="primary-email"], input[id^="primary-email"]').first().or(page.getByRole('textbox', { name: /email/i }).first())`.
Use `const emailField = findEmailField(page);` for both the `waitFor({ state: 'visible', timeout: STEP_MS })` check at line 317 and `humanType(emailField, email)` at line 326.

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/oracle-login-phase.test.ts`
Expected: PASS

---

### Task 3: Harden `clickNext` and `dismissCookieBanner` for chevron `Next` & short `"Decline"` dialogs

**Files:**
- Modify: `src/oracle/login-phase.mjs:134-144,212-219`
- Test: `test/oracle-login-phase.test.ts`

**Interfaces:**
- Produces:
  - `clickNext(page: Page): Promise<void>`
  - `dismissCookieBanner(page: Page): Promise<void>`

- [ ] **Step 1: Write failing Playwright DOM tests for `clickNext` and `dismissCookieBanner`**

Add Playwright DOM tests in `test/oracle-login-phase.test.ts`:
1. Render `<button class="button apply-flow-pagination__button text-color-secondary" aria-label="Cancel">Cancel</button>` and `<button class="apply-flow-pagination__button theme-color-1" aria-label="Next"></button>` (empty text, icon-only), call `clickNext(page)`, and assert only the `Next` button was clicked.
2. Render `<div role="dialog" aria-label="Cookie Consent Message"><button>Accept</button><button>Decline</button></div>`, call `dismissCookieBanner(page)`, and assert `"Decline"` was clicked.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/oracle-login-phase.test.ts`
Expected: FAIL (`clickNext` / `dismissCookieBanner` not exported, and `"Decline"` not matched).

- [ ] **Step 3: Export and update `clickNext(page)` and `dismissCookieBanner(page)` in `src/oracle/login-phase.mjs`**

- In `dismissCookieBanner(page)`: add `/^Decline$/i` right after `/^Decline All$/i` and `/^Accept$/i` after `/^Accept Cookies$/i`.
- In `clickNext(page)`: prefer `named` (`page.getByRole('button', { name: /^(next|continue|forward)$/i }).first()`), then `primary` (`page.locator('button.apply-flow-pagination__button.theme-color-1').first()`), then `arrow` (`page.locator('button.apply-flow-pagination__button').last()`).

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/oracle-login-phase.test.ts`
Expected: PASS

---

### Task 4: Full Verification & Live Re-Scan Check

**Files:**
- Check: `STATE.md`, `tasks/004-manual-test-fill.md`

- [ ] **Step 1: Run full verification suite**

Run: `corepack pnpm verify`
Expected: Exit code `0` (`eslint .`, `tsc --noEmit`, all `vitest run` tests, `secretlint "**/*"`, `check-docs.mjs`, `check-tracked.mjs` pass).

- [ ] **Step 2: Re-run live scan on `job_416` (`emvo-4790`)**

Run: `corepack pnpm scan --url "https://emvo.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_3002/requisitions/preview/4790" --headed`
Expected: `loginPhase` fills `#primary-email-0` (skipping `#honey-pot-1`), clicks `Next`, completes OTP if prompted, and reaches Section 1 for scanning.
