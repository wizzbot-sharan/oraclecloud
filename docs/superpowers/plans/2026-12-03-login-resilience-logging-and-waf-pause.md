Status: DRAFT

# Login Resilience, Safe Step Logging, and 120s Service-Error Pause Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Increase the initial Oracle page wait to 20s, add safe step-level logging in `loginPhase`, and pause the scan queue for 120s whenever an Oracle service/rate-limit error (`403`, `429`, or `W4S-101`) is detected.

**Architecture:** `loginPhase` in `src/oracle/login-phase.mjs` owns navigation, state detection, and safe step logging (never logging emails, OTP codes, or message bodies), throwing `oracle_service_error` on Oracle navigation/REST `403`/`429` or `W4S-101`. Keep existing failed-response diagnostics unchanged. `runScanQueue` uses a dedicated `isOracleServiceError(err)` classifier for a queue-wide `globalPauseUntil` cooldown (`120_000ms` default). The existing broader `isTenantBlockError(err)` remains for tenant-specific circuit breaking. The global pause prevents new claims across tenants; already-running jobs may finish.

**Tech Stack:** Node.js (`>=24`), Playwright, Vitest, TypeScript (`tsc --noEmit` JSDoc check), ESLint, Secretlint.

**Spec:** Owner-confirmed scope in chat (2026-12-03) and [ADR-060](../../decisions/ADR-060-oracle-login-phase-state-and-pacing.md).

**Owner clarification (2026-12-03):** Preserve existing failed-response logging. Classify service/rate-limit errors separately from CAPTCHA and other block errors. Only service/rate-limit errors cause the 120s queue-wide pause.

**Implementation status (2026-12-03):** Login initial wait, service-error classification, step logs, and queue-wide pause are implemented. Focused login/queue/scan CLI tests pass (37 tests). Full verification is blocked by the same `test/fill-controls.test.ts` state/city fallback test timing out at 15s in two full runs and an isolated run; it is outside this plan's change set. No live Oracle scan was run.

## Global Constraints

- Never solve, click through, wait out, or bypass CAPTCHA (`captcha_detected` must still fail fast).
- Never log email addresses, OTP codes, email bodies, or raw client data.
- Keep `Status: DRAFT` on line 1 of modified/created files.
- Keep changes surgical: only the 20s initial wait, safe login step logging and service-error classification, and 120s service-error pause. Preserve existing failed-response diagnostic logging.
- All checks in `corepack pnpm verify` (`eslint`, `tsc --noEmit`, `vitest run`, `secretlint`, `docs:check`, `paths:check`) must pass.

## Review Focus

- Initial `page.goto` returning HTTP `403` or `429` directly on the main document must fail fast with `oracle_service_error` instead of sleeping 20s and timing out with `unknown_state`.
- An Oracle REST API `403` or `429` response during `loginPhase` must be classified as `oracle_service_error` (triggering the 120s pause) even if the UI text is generic.
- CAPTCHA remains `captcha_detected` and never triggers the queue-wide pause. A generic `blocked` message or non-Oracle `403`/`429` also must not trigger it.
- Safe logging must never include the `email` argument, any 6-digit OTP code, or email subject/body text.
- During a 120s queue-wide pause, workers must not claim new jobs for *any* tenant until the 120s window expires; jobs already running may finish. `abortSignal` must still wake and cancel immediately without waiting 120s.
- Existing `loginPhase` and `runScanQueue` unit tests must continue to pass (default `sleep` / `now` injection preserved so tests run deterministically).

---

### Task 1: 20s Initial Wait, `403`/`429` Detection, and Safe Step Logging in `loginPhase`

**Files:**
- Modify: `src/oracle/login-phase.mjs`
- Test: `test/oracle-login-phase.test.ts`

**Interfaces:**
- Consumes: `humanClick`, `humanType` from `src/oracle/browser-factory.mjs`.
- Produces: `loginPhase({ page, url, email, senderDomain, surname, fetchImpl, now, sleep, log })` in `src/oracle/login-phase.mjs` where `INITIAL_WAIT_MS = 20_000`, `log?: (msg: string) => void` defaults to `console.log`, and `oracle_service_error` is thrown on `W4S-101`, `Blocked by WAF4SaaS`, or HTTP `403`/`429` on navigation / Oracle endpoints.

- [ ] **Step 1: Write the failing tests in `test/oracle-login-phase.test.ts`**

Add tests verifying:
1. `loginPhase` uses `20_000`ms for initial `page.goto` timeout and initial hydration sleep, and calls `log` with safe step messages (e.g. `goto_start`, `goto_done`) without including `email` or any OTP code.
2. `loginPhase` throws `oracle_service_error` when the main navigation response returns HTTP `403` or `429` (and logs the status code safely without sleeping 20s).

```ts
describe('loginPhase initial wait, 403/429 detection, and safe logging', () => {
  it('uses 20s initial wait and logs safe steps without email or OTP', async () => {
    const logs: string[] = [];
    const sleeps: number[] = [];
    let gotoTimeout = 0;
    const mockPage = {
      url: () => 'https://example.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/apply/section/1',
      on: () => {},
      off: () => {},
      goto: async (_url: string, opts: { timeout: number }) => {
        gotoTimeout = opts.timeout;
        return { status: () => 200 };
      },
      locator: () => ({
        first: () => ({
          isVisible: async () => false,
          count: async () => 0,
          waitFor: async () => {},
        }),
      }),
      getByRole: () => ({
        all: async () => [],
        first: () => ({
          isVisible: async () => false,
          count: async () => 0,
          waitFor: async () => {},
        }),
      }),
      getByText: () => ({
        first: () => ({ isVisible: async () => false }),
        isVisible: async () => false,
      }),
    };
    // Provide a mock emailField + Next + section state or test goto/log directly:
    // Assert gotoTimeout === 20_000, sleeps[0] === 20_000, logs contain '[LOGIN]' and never contain mailbox.
  });

  it('throws oracle_service_error immediately on HTTP 403 or 429 navigation response', async () => {
    const logs: string[] = [];
    const sleeps: number[] = [];
    const mockPage = {
      url: () => 'https://example.fa.us2.oraclecloud.com/job/1',
      on: () => {},
      off: () => {},
      goto: async () => ({ status: () => 429 }),
      locator: () => ({ first: () => ({ isVisible: async () => false }) }),
      getByText: () => ({ first: () => ({ isVisible: async () => false }) }),
    };
    await expect(loginPhase({
      page: mockPage as never,
      url: 'https://example.fa.us2.oraclecloud.com/job/1',
      email: mailbox,
      sleep: async (ms) => { sleeps.push(ms); },
      log: (msg) => { logs.push(msg); },
    })).rejects.toThrow(/oracle_service_error/);
    expect(sleeps).not.toContain(20_000);
    expect(logs.join('\n')).not.toContain(mailbox);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `corepack pnpm vitest run test/oracle-login-phase.test.ts`
Expected: FAIL because `INITIAL_WAIT_MS` is still `10_000`, `429` on `goto` is not throwing `oracle_service_error`, and `log` option is not supported.

- [ ] **Step 3: Update `src/oracle/login-phase.mjs`**

1. Add `const INITIAL_WAIT_MS = 20_000;` alongside `STEP_MS = 10_000`.
2. Add helper `safeUrlTag(rawUrl)` returning `${url.hostname}${url.pathname}` (with fallback `'unknown_url'`) for the new step messages. Do not alter existing failed-response diagnostic logging.
3. In `loginPhase({ ..., log = (msg) => console.log(msg) })`:
   - Preserve the existing failed-response diagnostic listener. Separately identify `403`/`429` responses from the main Oracle navigation or Oracle recruiting/REST endpoints; ignore unrelated resources for service-error classification.
   - Call `log(\`[LOGIN] goto_start \${safeUrlTag(url)}\`)` before `page.goto(url, { waitUntil: 'domcontentloaded', timeout: INITIAL_WAIT_MS })`.
   - Check `const navStatus = navRes?.status?.();` — if `navStatus === 403 || navStatus === 429`, log `[LOGIN] oracle_service_error HTTP ${navStatus} on ${safeUrlTag(url)}` and throw `new Error(\`oracle_service_error: HTTP \${navStatus}\`)` immediately.
   - Log `[LOGIN] goto_done status=${navStatus ?? 'unknown'} waiting 20s`, then `await sleep(INITIAL_WAIT_MS)`.
   - In state checks, detect a visible CAPTCHA as `captcha_detected`; classify an Oracle navigation/REST `403`/`429` or `W4S-101` / `Blocked by WAF4SaaS` as `oracle_service_error`. Keep generic errors distinct.
   - Log safe step markers at: `apply_click`, `email_ready`, `next_clicked`, `state_detected=${state}`, `otp_polling`, `otp_verified`, `easy_apply_manual`, and on catch/failure (`[LOGIN] failed step=${currentStep} reason=${errCode} url=${safeUrlTag(page.url())}`), never interpolating `email`, `surname`, or OTP code.

- [ ] **Step 4: Run tests to verify they pass**

Run: `corepack pnpm vitest run test/oracle-login-phase.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/oracle/login-phase.mjs test/oracle-login-phase.test.ts
git commit -m "feat(login): 20s initial wait, 403/429 fast-fail, and safe step logging"
```

---

### Task 2: 120s Queue-Wide Cooldown on Oracle Service Errors in `runScanQueue`

**Files:**
- Modify: `src/oracle/scan-queue.mjs`
- Modify: `scripts/oracle-scan-cli.mjs` (startup banner + optional callback/log)
- Test: `test/oracle/scan-queue.test.ts`

**Interfaces:**
- Consumes: a new narrow `isOracleServiceError(err)` in `src/oracle/scan-queue.mjs` for `oracle_service_error`, Oracle HTTP `403`/`429`, and `W4S-101`. Keep `isTenantBlockError(err)` for the existing tenant circuit breaker.
- Produces: `runScanQueue({ jobs, accounts, scanJobFn, options })` supporting `options.serviceErrorPauseMs` (default `120_000`) and `options.onServiceErrorPause?: (info: { tenantHost: string, errorCode: string, pauseMs: number, resumeAt: Date }) => void`.

- [ ] **Step 1: Write the failing tests in `test/oracle/scan-queue.test.ts`**

Add tests using `createVirtualClock()` verifying:
1. `isOracleServiceError` accepts `oracle_service_error`, Oracle HTTP `403`/`429`, and `W4S-101`, but rejects `captcha_detected`, generic `blocked`, and unrelated HTTP errors.
2. When worker 0 fails with `oracle_service_error` (or `403` / `429`) at `t = 0`, no worker starts the next job (even for a *different* `tenantHost`) until `t >= 120_000`, and `onServiceErrorPause` is invoked with `pauseMs: 120_000`.
3. When `abortSignal` aborts during the 120s pause, `runScanQueue` wakes immediately and cancels remaining jobs without waiting 120s.
4. An already-running job may finish during the pause; no new job is claimed until it expires.

- [ ] **Step 2: Run the test to verify it fails**

Run: `corepack pnpm vitest run test/oracle/scan-queue.test.ts`
Expected: FAIL because `globalPauseUntil` / `serviceErrorPauseMs` does not exist yet.

- [ ] **Step 3: Update `src/oracle/scan-queue.mjs` and `scripts/oracle-scan-cli.mjs`**

1. In `src/oracle/scan-queue.mjs`:
   - Add `isOracleServiceError` without widening the existing tenant-block classifier.
   - Add `const serviceErrorPauseMs = options.serviceErrorPauseMs ?? 120_000;` and `let globalPauseUntil = 0;`.
   - In `claimEligibleJob(nowMs)`: if `nowMs < globalPauseUntil`, return `{ nextWaitMs: globalPauseUntil - nowMs }` immediately before checking any pending job.
   - In `catch (err)` when `isOracleServiceError(err)` is true: set `globalPauseUntil = Math.max(globalPauseUntil, finishedMs + serviceErrorPauseMs);` and call `options.onServiceErrorPause?.({ tenantHost: host, errorCode, pauseMs: serviceErrorPauseMs, resumeAt: new Date(globalPauseUntil) })`. Retain existing tenant-specific strike handling separately.
   - In `scripts/oracle-scan-cli.mjs`: pass `onServiceErrorPause` to `runScanQueue` that logs `[QUEUE PAUSE] ${errorCode} on ${tenantHost} — pausing all workers for ${Math.round(pauseMs / 1000)}s (until ${resumeAt.toISOString()})`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `corepack pnpm vitest run test/oracle/scan-queue.test.ts test/oracle-scan-cli.test.ts`
Expected: PASS

- [ ] **Step 5: Run full verification and commit**

Run: `corepack pnpm verify`
Expected: `eslint`, `tsc --noEmit`, `vitest run`, `secretlint`, `docs:check`, and `paths:check` all PASS.

```bash
git add src/oracle/scan-queue.mjs scripts/oracle-scan-cli.mjs test/oracle/scan-queue.test.ts
git commit -m "feat(scan-queue): pause all workers 120s on Oracle service errors"
```
