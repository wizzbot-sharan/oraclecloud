Status: DRAFT

# Dynamic Browser Version & Per-Identity Fingerprint Presets Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate the `Chrome/131` User-Agent version mismatch in `persistent: true` headless mode (both local Chrome and Railway Chromium) and give each worker/client a deterministic, distinct desktop viewport/screen/hardware preset.

**Architecture:** `src/oracle/browser-factory.mjs` caches the real launched browser version once per process so `buildHeadlessUserAgent()` always matches the active binary (local Chrome or Railway Chromium). A deterministic `selectFingerprintPreset(key)` helper picks one of several common desktop profiles (`1440×900`, `1536×864`, `1366×768`, `1280×800`, `4`/`8`/`12` cores, `8` GB RAM) and passes it into `buildContextOptions()` and `stealthInitScript()`. `oracle-scan-cli.mjs` and `oracle-fill-cli.mjs` pass `fingerprintKey` (`scan-${workerIndex + 1}` or `applywizzId`).

**Tech Stack:** Node.js `>=24` ESM (`.mjs`), Playwright, Vitest, TypeScript (`checkJs`/`tsc --noEmit`), ESLint.

## Global Constraints

- `headless: true` remains default everywhere; `--headed` overrides locally only.
- Never randomize Canvas or Audio fingerprints per read (keep genuine Chromium rendering).
- Keep `rebrowser-playwright` out of this pass (standard `playwright` remains, with `channel: 'chrome'` local preference and Chromium fallback on Railway).

## Review Focus

- **Persistent headless UA mismatch:** `createStealthContext({ persistent: true, headless: true })` must report the exact launched Chrome/Chromium major version in `navigator.userAgent`, never falling back to `'131'` when a real browser is present.
- **Deterministic presets:** Passing the same `fingerprintKey` (e.g. `'scan-1'`) always produces the same viewport/screen/hardware profile, while `'scan-1'`, `'scan-2'`, and `'scan-3'` produce distinct presets.
- **Screen vs. viewport consistency:** `window.screen.width`/`height` and `window.outerWidth`/`outerHeight` match the selected preset viewport so headless checks don't see `1440×900` viewport inside a `800×600` screen.

---

### Task 1: Dynamic Version Detection + Fingerprint Presets in `browser-factory.mjs`

**Files:**
- Modify: `src/oracle/browser-factory.mjs:55-260`
- Test: `test/browser-stealth.test.ts`

**Interfaces:**
- Produces: `selectFingerprintPreset(key?: string): { viewport: { width: number, height: number }, hardwareConcurrency: number, deviceMemory: number }`
- Updates: `createStealthContext(options?: { ..., fingerprintKey?: string })`

- [ ] **Step 1: Write failing tests in `test/browser-stealth.test.ts`**
  - Test `selectFingerprintPreset('scan-1')`, `('scan-2')`, `('scan-3')` are deterministic and produce distinct viewports/concurrency.
  - Test `createStealthContext({ persistent: true, profileDir, headless: true, fingerprintKey: 'scan-2' })` reports `navigator.userAgent` matching the actual browser major version (not hardcoded `131` if newer) and `window.innerWidth` / `navigator.hardwareConcurrency` matching the preset.

- [ ] **Step 2: Run focused test to verify failure**
  - Run: `corepack pnpm exec vitest run test/browser-stealth.test.ts`
  - Expected: FAIL (`selectFingerprintPreset` not defined).

- [ ] **Step 3: Implement in `src/oracle/browser-factory.mjs`**
  - Add `FINGERPRINT_PRESETS` (4 realistic desktop sizes + `hardwareConcurrency` `4`/`8`/`12` + `deviceMemory: 8`) and `selectFingerprintPreset(key)`.
  - Add cached `detectBrowserVersion(args)` (runs once per process when `persistent: true && headless: true` and `cachedBrowserVersion` is unset) so `buildHeadlessUserAgent(version)` matches local Chrome or Railway Chromium.
  - Pass `fingerprintKey` preset into `buildContextOptions` and `stealthInitScript` (`hardwareConcurrency`, `deviceMemory`, `screen.width`/`height` alignment).

- [ ] **Step 4: Run `test/browser-stealth.test.ts` to verify pass**
  - Run: `corepack pnpm exec vitest run test/browser-stealth.test.ts`
  - Expected: PASS.

---

### Task 2: Pass `fingerprintKey` from Scan & Fill CLIs

**Files:**
- Modify: `scripts/oracle-scan-cli.mjs:256-263`
- Modify: `scripts/oracle-fill-cli.mjs:313-321, 444-452`

- [ ] **Step 1: Wire `fingerprintKey` in `oracle-scan-cli.mjs` and `oracle-fill-cli.mjs`**
  - `oracle-scan-cli.mjs`: pass `fingerprintKey: `scan-${account.index + 1}``.
  - `oracle-fill-cli.mjs`: pass `fingerprintKey: item.applywizzId` (and `clientKey` in `answer_set` mode).

- [ ] **Step 2: Run full static checks and tests**
  - Run: `corepack pnpm lint && corepack pnpm typecheck && corepack pnpm secrets && corepack pnpm docs:check && corepack pnpm paths:check`
  - Run: `corepack pnpm exec vitest run test/browser-stealth.test.ts test/oracle-scan-cli.test.ts test/oracle-fill-cli.test.ts`
  - Expected: All pass cleanly.
