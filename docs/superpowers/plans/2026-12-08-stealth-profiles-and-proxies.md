Status: DRAFT

# Stealth Profiles, Fingerprint Hardening & Optional Proxy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate blank-browser detection on Oracle Recruiting Cloud by wiring per-worker persistent profiles (`scan-1..3`) for scanning, lightweight per-client `storageState` JSON for filling, expanded headless fingerprint hardening, and optional `PROXY_URLS` support.

**Architecture:** `src/oracle/browser-factory.mjs` remains the single browser session factory. `oracle-scan-cli.mjs` switches to `persistent: true` with isolated directories `.diagnostics/profiles/scan-${workerIndex + 1}` (1:1 with `TEST_EMAIL_1..3`), seeded once via `scripts/warm-profiles.mjs`. `oracle-fill-cli.mjs` remains ephemeral (`persistent: false`) to prevent multi-GB cache bloat, loading/saving per-client cookies and `localStorage` via `.diagnostics/profiles/clients/<applywizz_id>.json`.

**Tech Stack:** Node.js `>=24` ESM (`.mjs`), Playwright (`channel: 'chrome'` fallback to Chromium), Vitest, TypeScript (`checkJs`/`tsc --noEmit`), ESLint.

## Global Constraints

- `headless: true` is the default everywhere (local and Railway); `--headed` overrides locally only.
- `TEST_EMAIL_1..3` remain unchanged.
- Never share one `profileDir` across parallel workers; each worker `i` (`0..2`) owns `scan-${i + 1}`.
- Never commit `.diagnostics/` profile folders, `storageState` JSONs, or proxy credentials (`PROXY_URLS` lives in `.env` / Railway env only).
- `DRY_FILL=true` remains the default global submission blocker.

## Review Focus

- **Parallel profile lock collision:** Two scan workers opening the same `profileDir` simultaneously throws Chromium `ProcessSingleton` lock errors — pinned by deterministic `scan-${account.index + 1}` mapping.
- **Persistent headless UA leak:** `launchPersistentContext` in `browser-factory.mjs` previously omitted `browserVersion`, leaving `HeadlessChrome` in `User-Agent` — fixed by reading `context.browser()?.version()` or applying `buildHeadlessUserAgent` consistently.
- **Missing or corrupt `storageStatePath`:** First run for a client has no `.json` yet, or a partial file could be unreadable — `createStealthContext` must only pass `storageState` when the file exists and is valid JSON, and create parent dirs before saving on `close()`.
- **Invalid/malformed `PROXY_URLS`:** Empty entries, missing schemes, or invalid URLs in `PROXY_URLS` must be skipped or fail cleanly without leaking credentials in logs.
- **Unsafe `applywizz_id` path characters:** Client IDs used in `storageStatePath` filenames must be sanitized (`replace(/[^A-Za-z0-9_-]/g, '_')`) to prevent path traversal.

---

### Task 1: Expand `browser-factory.mjs` (Fingerprint Hardening, Persistent UA Fix, `storageStatePath`, `proxy`)

**Files:**
- Modify: `src/oracle/browser-factory.mjs`
- Modify: `.env.example`
- Test: `test/browser-stealth.test.ts`

**Interfaces:**
- Produces: `parseProxyUrls(raw?: string): Array<{ server: string, username?: string, password?: string }>`
- Produces: `selectProxyForKey(proxies, key): { server: string, username?: string, password?: string } | undefined`
- Updates: `createStealthContext(options?: { persistent?: boolean, profileDir?: string, storageStatePath?: string, proxy?: { server: string, username?: string, password?: string }, headless?: boolean, extraArgs?: string[] })`

- [ ] **Step 1: Write failing tests in `test/browser-stealth.test.ts`**
  - Test `parseProxyUrls('http://user:pass@1.2.3.4:8080, http://5.6.7.8:3128')` returns structured Playwright proxy objects without throwing on empty strings.
  - Test `createStealthContext({ storageStatePath })` loads existing state when present and writes updated cookies/`localStorage` JSON on `close()`, while tolerating a missing initial file.
  - Test `stealthInitScript` sets non-zero `window.outerWidth`/`outerHeight`, `navigator.hardwareConcurrency >= 4`, and masks `SwiftShader` WebGL renderer strings.

- [ ] **Step 2: Run focused test to verify failure**
  - Run: `corepack pnpm exec vitest run test/browser-stealth.test.ts`
  - Expected: FAIL (`parseProxyUrls` not exported / `storageStatePath` not saved).

- [ ] **Step 3: Implement changes in `src/oracle/browser-factory.mjs` and `.env.example`**
  - Add `parseProxyUrls` & `selectProxyForKey` helpers.
  - Add `--disable-dev-shm-usage` to `args` (Docker/Railway compatibility).
  - Expand `stealthInitScript()` with WebGL vendor/renderer masking (when `SwiftShader` detected), `navigator.permissions.query`, `outerWidth`/`outerHeight`, and `hardwareConcurrency`/`deviceMemory` floors.
  - Fix `persistent: true` UA handling and add `storageStatePath` load/save + `proxy` option in `createStealthContext()`.
  - Add `# PROXY_URLS=` to `.env.example`.

- [ ] **Step 4: Run `test/browser-stealth.test.ts` to verify pass**
  - Run: `corepack pnpm exec vitest run test/browser-stealth.test.ts`
  - Expected: PASS.

---

### Task 2: Per-Worker Persistent Profiles in `oracle-scan-cli.mjs` + `warm-profiles.mjs`

**Files:**
- Modify: `scripts/oracle-scan-cli.mjs:240-255`
- Create: `scripts/warm-profiles.mjs`
- Modify: `package.json` (add `"warm:profiles": "node scripts/warm-profiles.mjs"`)
- Test: `test/oracle-scan-cli.test.ts`

**Interfaces:**
- Produces: `scanProfileDirForWorker(workerIndex: number, rootDir?: string): string`
- Consumes: `createStealthContext({ persistent: true, profileDir, proxy, headless })`

- [ ] **Step 1: Write failing test in `test/oracle-scan-cli.test.ts`**
  - Assert `scanProfileDirForWorker(0)` → `.diagnostics/profiles/scan-1`, `(1)` → `scan-2`, `(2)` → `scan-3` (distinct per worker).

- [ ] **Step 2: Run focused test to verify failure**
  - Run: `corepack pnpm exec vitest run test/oracle-scan-cli.test.ts`
  - Expected: FAIL (`scanProfileDirForWorker` not defined).

- [ ] **Step 3: Implement `scanProfileDirForWorker` in `scripts/oracle-scan-cli.mjs` and create `scripts/warm-profiles.mjs`**
  - Update `scanOneJob` in `oracle-scan-cli.mjs` to call `createStealthContext({ persistent: true, profileDir: scanProfileDirForWorker(account.index), proxy, headless: !ctx.headed })`.
  - Create `scripts/warm-profiles.mjs` to visit neutral public pages (e.g. `https://www.wikipedia.org`, `https://www.oracle.com/careers/`) across `scan-1..3` sequentially (or `--workers N`, `--headed`) so each profile starts with real cache and cookies.
  - Register `"warm:profiles"` in `package.json`.

- [ ] **Step 4: Run `test/oracle-scan-cli.test.ts` to verify pass**
  - Run: `corepack pnpm exec vitest run test/oracle-scan-cli.test.ts`
  - Expected: PASS.

---

### Task 3: Per-Client `storageState` JSON in `oracle-fill-cli.mjs`

**Files:**
- Modify: `scripts/oracle-fill-cli.mjs:300-310, 430-440`
- Test: `test/oracle-fill-cli.test.ts`

**Interfaces:**
- Produces: `clientStorageStatePath(clientId: string, rootDir?: string): string`
- Consumes: `createStealthContext({ persistent: false, storageStatePath, proxy, headless })`

- [ ] **Step 1: Write failing test in `test/oracle-fill-cli.test.ts`**
  - Assert `clientStorageStatePath('AW-101')` returns `.diagnostics/profiles/clients/AW-101.json` and sanitizes unsafe characters (`../evil` → `___evil.json`).

- [ ] **Step 2: Run focused test to verify failure**
  - Run: `corepack pnpm exec vitest run test/oracle-fill-cli.test.ts`
  - Expected: FAIL (`clientStorageStatePath` not defined).

- [ ] **Step 3: Wire `storageStatePath` and optional `proxy` into `scripts/oracle-fill-cli.mjs`**
  - Update `fillDbItem` (using `item.applywizzId`) and `answer_set` mode (using `opts.clientId || 'test-client'`).

- [ ] **Step 4: Run full verification**
  - Run: `corepack pnpm verify`
  - Expected: ESLint, `tsc --noEmit`, all Vitest suites, `secretlint`, and docs/tracked checks pass.

---

## How to Run After Implementation

1. **One-time warm-up of the 3 scanner profiles (headless by default, or pass `--headed`):**
   ```bash
   corepack pnpm warm:profiles
   ```
2. **Run scanner (uses 3 isolated persistent profiles `scan-1..3` automatically, headless by default):**
   ```bash
   corepack pnpm scan --unscanned --limit 5
   # Or via Dispatch Console:
   corepack pnpm viewer
   ```
3. **Run dry-run fill (uses lightweight per-client `storageState` JSONs, headless by default, `DRY_FILL=true`):**
   ```bash
   corepack pnpm fill:dry-run --client <applywizz_id> --job-key <job_key>
   # Add --headed only when you want to watch a live browser locally
   ```
4. **Optional Railway proxies:** Set `PROXY_URLS=http://user:pass@host:port,...` in `.env` or Railway environment variables (leave empty locally).
