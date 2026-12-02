Status: DRAFT

# Viewport Centering & Oracle Grid Combobox Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Guarantee that every control and dropdown option we interact with is vertically centered in the viewport (in both headless and headed Chromium, across `window` and inner scroll containers) and that `commitCombo` matches and commits Oracle's `role="grid"` / `.cx-select__list-item` combobox popups.

**Architecture:** `centerInViewport(locator)` in `src/oracle/browser-factory.mjs` centers elements via `scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })`, then compensates for sticky headers or inner `overflow-y: auto|scroll|overlay` containers by scrolling scrollable ancestors (including Shadow DOM hosts) and `globalThis` toward `innerHeight / 2`. `commitCombo` in `src/oracle/fill-controls.mjs` extends its option selectors with `.cx-select__list-item, [role="gridcell"]` (matching `resolveComboOptions`) and triggers a `mousedown`+`mouseup`+`click()` DOM fallback whenever a country suggestion remains visible or `aria-expanded === 'true'`.

**Tech Stack:** Node.js ESM (`mjs`), Playwright (`playwright`), TypeScript JSDoc check (`tsc --noEmit`), ESLint, Vitest (headless Chromium).

**Spec:** Live Playwright MCP inspection of `https://fa-evmr-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/42147/apply/section/1` (2026-12-01) and `AGENTS.md` project boundaries.

## Global Constraints

- Mark authored files `Status: DRAFT`.
- Never place real secrets, client records, OTPs, or raw HTML/artifacts in repo files, tests, or logs.
- All changes must pass `corepack pnpm verify` (`eslint .`, `tsc --noEmit`, `vitest run`, `secretlint "**/*"`, `node scripts/check-docs.mjs`, `node scripts/check-tracked.mjs`).
- Headless and headed parity: centering must not rely on a specific viewport height (`683px`, `720px`, `900px`) or on `window` being the sole scroll container.

## Review Focus

- **Inner scroll container (`window` unscrollable):** When `document.documentElement.scrollHeight === window.innerHeight` and an ancestor `div` has `overflow-y: auto` with a sticky header, `centerInViewport` must scroll that ancestor so `rect.top` lands near `innerHeight / 2`.
- **Oracle `role="grid"` / `role="gridcell"` / `.cx-select__list-item` popup:** `commitCombo` must locate and click `.cx-select__list-item` / `[role="gridcell"]` options in both `firstCountrySuggestion` and general combobox modes.
- **Sticky header / overlay intercepting `humanClick`:** When `aria-expanded` is absent (`null`) or remains `'true'` and the suggestion stays visible after `clickControl`, the `mousedown`+`mouseup`+`click()` fallback must commit the selection.
- **Already-near-top elements (`scrollTop === 0`):** If `scrollTop` cannot scroll higher, `centerInViewport` must not throw or oscillate; `rect.top` stays at its natural top position without infinite loops.
- **Headless vs headed viewport sizes:** Assertions in tests must use relative `window.innerHeight` / `stickyHeaderBottom` bounds rather than hardcoded pixel heights.

---

### Task 1: Ancestor-Aware `centerInViewport` in `src/oracle/browser-factory.mjs`

**Files:**
- Modify: `src/oracle/browser-factory.mjs:171-185`
- Test: `test/fill-controls.test.ts`

**Interfaces:**
- Consumes: Playwright `Locator`
- Produces: `export async function centerInViewport(locator: Locator): Promise<void>`

- [ ] **Step 1: Write the failing test in `test/fill-controls.test.ts`**

Add a test in `describe('synthetic Oracle control writes', ...)` verifying that `centerInViewport` / `fillControl` centers an input inside an inner `overflow-y: auto; height: 100vh` scroll container (where `window` cannot scroll) below a `70px` fixed sticky header:

```ts
  it('centers controls inside an inner overflow-y scroll container when window cannot scroll', async () => {
    await page.setContent(`
      <style>html, body { margin: 0; height: 100%; overflow: hidden; }</style>
      <div style="position:fixed;top:0;left:0;right:0;height:70px;background:#fff;z-index:9999;">Sticky Header</div>
      <div id="inner-scroller" style="height:100vh;overflow-y:auto;">
        <div style="height:1400px;">Top Spacer</div>
        <div class="phone-row">
          <input role="combobox" aria-expanded="false">
          <input type="tel">
          <div role="grid" class="cx-select__list" hidden>
            <div role="row"><div role="gridcell" class="cx-select__list-item">+1 (United States)</div></div>
          </div>
        </div>
        <div style="height:1400px;">Bottom Spacer</div>
      </div>
    `);
    await page.evaluate(() => {
      const scroller = document.getElementById('inner-scroller')!;
      scroller.scrollTop = 1380; // puts .phone-row under the 70px sticky header
      const input = document.querySelector('.phone-row input[role="combobox"]') as HTMLInputElement;
      const list = document.querySelector('.cx-select__list') as HTMLElement;
      input.addEventListener('input', () => { list.hidden = false; input.setAttribute('aria-expanded', 'true'); });
      list.querySelector('.cx-select__list-item')?.addEventListener('click', () => {
        input.value = '+1';
        input.setAttribute('aria-expanded', 'false');
        list.hidden = true;
      });
    });
    await fillControl(page, field('phone', '.phone-row'), { country: 'United States', number: '5735370780' }, { humanPace: true });
    const rect = await page.locator('.phone-row input[role="combobox"]').evaluate(el => el.getBoundingClientRect());
    const vh = await page.evaluate(() => window.innerHeight);
    expect(rect.top).toBeGreaterThan(100);
    expect(rect.bottom).toBeLessThan(vh - 100);
    expect(await page.locator('.phone-row input[role="combobox"]').inputValue()).toBe('+1');
  }, 15000);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/fill-controls.test.ts -t "centers controls inside an inner overflow-y scroll container"`
Expected: FAIL with `fill_combobox_uncommitted` (because `.cx-select__list-item` / `[role="gridcell"]` is not yet matched, and/or `centerInViewport` does not walk scrollable ancestors).

- [ ] **Step 3: Update `centerInViewport(locator)` in `src/oracle/browser-factory.mjs`**

Update `centerInViewport(locator)` so that after `el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })`, if `rect.top < 160 || rect.bottom > globalThis.innerHeight - 160`:
1. Walk up `el` via `parentElement` (and `getRootNode()?.host` if crossing a ShadowRoot).
2. For each ancestor where `/(auto|scroll|overlay)/.test(getComputedStyle(anc).overflowY)` and `anc.scrollHeight > anc.clientHeight`, measure `curRect = el.getBoundingClientRect()`, compute `delta = (curRect.top + curRect.height / 2) - (globalThis.innerHeight / 2)`, and if `Math.abs(delta) > 20`, call `anc.scrollBy({ top: delta, behavior: 'instant' })`.
3. Re-measure `finalRect = el.getBoundingClientRect()`; if still `finalRect.top < 160 || finalRect.bottom > globalThis.innerHeight - 160`, call `globalThis.scrollBy({ top: (finalRect.top + finalRect.height / 2) - (globalThis.innerHeight / 2), behavior: 'instant' })`.

- [ ] **Step 4: Run `test/fill-controls.test.ts` after Task 2 is also in place (or verify centering test directly)**

Run: `corepack pnpm vitest run test/browser-stealth.test.ts`
Expected: PASS (6/6).

---

### Task 2: Oracle `role="grid"` / `.cx-select__list-item` Support & Visible-Suggestion DOM Fallback in `src/oracle/fill-controls.mjs`

**Files:**
- Modify: `src/oracle/fill-controls.mjs:251-280`
- Test: `test/fill-controls.test.ts`

**Interfaces:**
- Consumes: `centerInViewport`, `humanClick`, `humanType` from `src/oracle/browser-factory.mjs`
- Produces: Updated `commitCombo(page, locator, value, firstCountrySuggestion, humanPace, hints)` matching `.cx-select__list-item` and `[role="gridcell"]`

- [ ] **Step 1: Write the failing tests in `test/fill-controls.test.ts`**

Add tests covering:
1. Oracle's live `role="grid"` / `role="row"` / `role="gridcell"` / `.cx-select__list-item` country popup (including `+1 (United States)` and `+1 (United States Minor Outlying Islands)`).
2. Fallback `mousedown`+`mouseup`+`click()` when `aria-expanded` is absent (`null`) or `humanClick` does not close the visible suggestion.

```ts
  it('commits Oracle role="grid" / .cx-select__list-item phone country suggestions', async () => {
    await page.setContent(`
      <div class="phone-row">
        <input id="cc" role="combobox" aria-controls="cc-listbox" aria-expanded="false">
        <input type="tel">
        <div id="cc-listbox" role="grid" class="cx-select__list" hidden>
          <div role="row"><div role="gridcell" class="cx-select__list-item">+1 (United States)</div></div>
          <div role="row"><div role="gridcell" class="cx-select__list-item">+1 (United States Minor Outlying Islands)</div></div>
        </div>
      </div>
    `);
    await page.evaluate(() => {
      const input = document.querySelector('#cc') as HTMLInputElement;
      const list = document.querySelector('#cc-listbox') as HTMLElement;
      input.addEventListener('input', () => { list.hidden = false; input.setAttribute('aria-expanded', 'true'); });
      list.querySelectorAll('.cx-select__list-item').forEach((item, idx) => {
        item.addEventListener('click', () => {
          input.value = '+1';
          input.dataset.idx = String(idx);
          input.setAttribute('aria-expanded', 'false');
          list.hidden = true;
        });
      });
    });
    await fillControl(page, field('phone', '.phone-row'), { country: '+1 (United States)', number: '5735370780' }, { humanPace: true });
    expect(await page.locator('#cc').inputValue()).toBe('+1');
    expect(await page.locator('#cc').getAttribute('data-idx')).toBe('0');
  }, 15000);

  it('commits phone country option via mousedown/click fallback even when aria-expanded is absent', async () => {
    await page.setContent(`
      <div style="position:fixed;inset:0;z-index:9999;background:transparent;"></div>
      <div class="phone-row">
        <input role="combobox" aria-controls="cc-listbox-2">
        <input type="tel">
        <div id="cc-listbox-2" role="grid" class="cx-select__list" hidden>
          <div role="row"><div role="gridcell" class="cx-select__list-item">+1 (United States)</div></div>
        </div>
      </div>
    `);
    await page.evaluate(() => {
      const input = document.querySelector('.phone-row input[role="combobox"]') as HTMLInputElement;
      const list = document.querySelector('#cc-listbox-2') as HTMLElement;
      input.addEventListener('input', () => { list.hidden = false; });
      list.querySelector('.cx-select__list-item')?.addEventListener('mousedown', () => {
        input.value = '+1';
        list.hidden = true;
      });
    });
    await fillControl(page, field('phone', '.phone-row'), { country: 'United States', number: '5735370780' }, { humanPace: true });
    expect(await page.locator('.phone-row input[role="combobox"]').inputValue()).toBe('+1');
  }, 15000);
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `corepack pnpm vitest run test/fill-controls.test.ts -t "commits Oracle role"`
Expected: FAIL with `fill_combobox_uncommitted`.

- [ ] **Step 3: Update `commitCombo` in `src/oracle/fill-controls.mjs`**

1. Extract a shared option selector constant in `src/oracle/fill-controls.mjs` (used by `resolveComboOptions`, `commitCombo` `suggestions`, and `commitCombo` `allOptions`):
   `const COMBO_OPTION_SELECTOR = '[role="option"], [role="gridcell"], .cx-select-option, .cx-select__list-item, .cx-multi-select__list-item, [role="listbox"] li, .cx-select-dropdown li';`
2. In `commitCombo` (`firstCountrySuggestion` branch), after `await clickControl(page, suggestions.first(), humanPace)`:
   Check `if (await locator.getAttribute('aria-expanded') === 'true' || await suggestions.first().isVisible().catch(() => false))` and dispatch `mousedown`, `mouseup`, and `el.click()` on `suggestions.first()` inside `evaluate(...)`.

- [ ] **Step 4: Run `test/fill-controls.test.ts`**

Run: `corepack pnpm vitest run test/fill-controls.test.ts`
Expected: PASS (all 31 tests in `test/fill-controls.test.ts`).

---

### Task 3: Full Headless Verification Suite

**Files:**
- Verify: entire repository

- [ ] **Step 1: Run full verification suite (`BypassSandbox: true` required for `test/viewer.test.ts`)**

Run: `corepack pnpm verify`
Expected: Exit code `0`; `eslint .`, `tsc --noEmit`, `vitest run` (all 21 test files), `secretlint "**/*"`, `check-docs.mjs`, and `check-tracked.mjs` all pass.

- [ ] **Step 2: Provide headed & headless dry-run command for live Oracle visual check**

Hand off to owner to re-run `job_415` in headed (and optionally headless) mode to visually confirm viewport centering and `+1 (United States)` commitment.
