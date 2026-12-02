Status: DRAFT

# Oracle Address Cascade & Combobox Query Cases Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fill Oracle US address fields in Oracle's natural dependency order (`Country → Address Line 1 → Address Line 2 → State → City → County → Postal Code`) while trying per-question query cases (e.g. `KS` ↔ `Kansas`, `Overland Park, KS` → `Overland Park`) with a 2–3s settle window and evaluating the best visible dropdown option.

**Architecture:** `addressCascadeRank` in `src/oracle/fill-phase.mjs` reorders address fields so `State` scopes `City` and `Postal Code`, `City` autofills `County`, and `Postal Code` sees a single narrowed match. `commitCombo` in `src/oracle/fill-controls.mjs` builds ordered query cases via `buildComboQueries(field, value)` using a 50-state `US_STATE_MAP`, waits 2s in `humanPace` for options to settle, evaluates the best candidate using both state codes and full names in `pickComboCandidate`, and `humanClick` in `src/oracle/browser-factory.mjs` bounds `boundingBox` to 5s to avoid 30s `fill_actionability` stalls.

**Tech Stack:** Node.js ESM (`mjs`), Playwright (`playwright`), TypeScript JSDoc check (`tsc --noEmit`), ESLint, Vitest.

**Spec:** Live Playwright MCP inspection of `https://fa-evmr-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/42147/apply/section/1` (2026-12-01) and `AGENTS.md` project boundaries.

## Global Constraints

- Mark authored files `Status: DRAFT`.
- Never place real secrets, client records, OTPs, or raw HTML/artifacts in repo files, tests, or logs.
- All changes must pass `corepack pnpm verify` (`eslint .`, `tsc --noEmit`, `vitest run`, `secretlint "**/*"`, `node scripts/check-docs.mjs`, `node scripts/check-tracked.mjs`).
- Keep existing `fillControl` and `dryRunFillCurrentSection` public signatures backward-compatible.

## Review Focus

- **State code vs full name (`KS` vs `Kansas`):** When `State` (`region2`) is resolved as `"KS"` but Oracle's dropdown only lists `"Kansas"`, `commitCombo` must try `"KS"`, see 0 options, fall back to `"Kansas"`, and verify `observed === "Kansas"`.
- **Comma-joined City (`"Overland Park, KS"`):** When `City` is resolved as `"Overland Park, KS"` but Oracle's option is `"Overland Park, Johnson, Kansas"`, `commitCombo` must try `"Overland Park, KS"`, fall back to `"Overland Park"`, and select `"Overland Park, Johnson, Kansas"`.
- **StateHint matching both code and full name:** In `pickComboCandidate`, `stateHint: "KS"` must match options ending in `", Kansas"` as well as `", KS"`.
- **County autofilled by City:** After `City` selects `"Overland Park, Johnson, Kansas"` and Oracle autofills `County = "Johnson"`, `fill-phase.mjs` must skip `County` as prefilled rather than overwriting it.
- **Transient option detach during `humanClick`:** `humanClick` must bound `locator.boundingBox({ timeout: 5000 })` so a re-rendering dropdown option does not hang 30s and throw `fill_actionability`.

---

### Task 1: Address Cascade Reorder & Hint Propagation in `src/oracle/fill-phase.mjs`

**Files:**
- Modify: `src/oracle/fill-phase.mjs:199-210`, `src/oracle/fill-phase.mjs:420-452`
- Test: `test/fill-phase.test.ts`

**Interfaces:**
- Consumes: `fillControl(page, field, value, options)` from `src/oracle/fill-controls.mjs`
- Produces: `addressCascadeRank(field)` returning `0..6` (`State = 3`, `City = 4`, `County = 5`, `Postal Code = 6`) and `addressHints: { cityHint?: string, countyHint?: string, stateHint?: string }`

- [ ] **Step 1: Write the failing test in `test/fill-phase.test.ts`**

Add a test in `test/fill-phase.test.ts` verifying that `dryRunFillCurrentSection` fills `State` (`rank 3`) before `City` (`rank 4`), skips `County` (`rank 5`) when `City` autofills it, then fills `Postal Code` (`rank 6`) with `hints: { cityHint, countyHint, stateHint }`:

```ts
  it('fills State before City, skips autofilled County, and fills Postal Code last', async () => {
    const order: string[] = [];
    await page.setContent(`
      <form>
        <div class="input-row"><label>Country *</label><input name="country" role="combobox" value="United States"></div>
        <div class="input-row"><label>Postal Code *</label><input name="postalCode" role="combobox" aria-controls="zip-list"></div>
        <div id="zip-list" role="grid" class="cx-select__list" hidden></div>
        <div class="input-row"><label>County *</label><input name="region1" role="combobox"></div>
        <div class="input-row"><label>City *</label><input name="city" role="combobox" aria-controls="city-list"></div>
        <div id="city-list" role="grid" class="cx-select__list" hidden></div>
        <div class="input-row"><label>State *</label><input name="region2" role="combobox" aria-controls="state-list"></div>
        <div id="state-list" role="grid" class="cx-select__list" hidden></div>
      </form>
    `);
    await page.evaluate(() => {
      const state = document.querySelector('[name="region2"]') as HTMLInputElement;
      const city = document.querySelector('[name="city"]') as HTMLInputElement;
      const county = document.querySelector('[name="region1"]') as HTMLInputElement;
      const zip = document.querySelector('[name="postalCode"]') as HTMLInputElement;
      state.addEventListener('input', () => {
        const box = document.querySelector('#state-list') as HTMLElement;
        box.hidden = false;
        box.innerHTML = state.value === 'Kansas' ? '<div role="gridcell" class="cx-select__list-item">Kansas</div>' : '';
        box.querySelector('.cx-select__list-item')?.addEventListener('click', () => { state.value = 'Kansas'; box.hidden = true; (window as unknown as { order: string[] }).order = [...((window as unknown as { order: string[] }).order || []), 'state']; });
      });
      city.addEventListener('input', () => {
        const box = document.querySelector('#city-list') as HTMLElement;
        box.hidden = false;
        box.innerHTML = city.value === 'Overland Park' ? '<div role="gridcell" class="cx-select__list-item">Overland Park, Johnson, Kansas</div>' : '';
        box.querySelector('.cx-select__list-item')?.addEventListener('click', () => { city.value = 'Overland Park'; county.value = 'Johnson'; box.hidden = true; (window as unknown as { order: string[] }).order = [...((window as unknown as { order: string[] }).order || []), 'city']; });
      });
      zip.addEventListener('input', () => {
        const box = document.querySelector('#zip-list') as HTMLElement;
        box.hidden = false;
        box.innerHTML = '<div role="gridcell" class="cx-select__list-item">66223, Overland Park, Johnson, Kansas</div>';
        box.querySelector('.cx-select__list-item')?.addEventListener('click', () => { zip.value = '66223'; box.hidden = true; (window as unknown as { order: string[] }).order = [...((window as unknown as { order: string[] }).order || []), 'zip']; });
      });
    });
    const section = {
      key: 's1',
      fields: [
        { key: 's1:c', name: 'country', label: 'Country *', type: 'select', locatorHints: { selector: '[name="country"]' } },
        { key: 's1:z', name: 'postalCode', label: 'Postal Code *', type: 'select', locatorHints: { selector: '[name="postalCode"]' } },
        { key: 's1:co', name: 'region1', label: 'County *', type: 'select', locatorHints: { selector: '[name="region1"]' } },
        { key: 's1:ci', name: 'city', label: 'City *', type: 'select', locatorHints: { selector: '[name="city"]' } },
        { key: 's1:st', name: 'region2', label: 'State *', type: 'select', locatorHints: { selector: '[name="region2"]' } }
      ]
    };
    const res = await dryRunFillCurrentSection(page, section, [
      { questionKey: 's1:c', value: 'United States' },
      { questionKey: 's1:z', value: '66223' },
      { questionKey: 's1:co', value: 'Johnson, KS' },
      { questionKey: 's1:ci', value: 'Overland Park, KS' },
      { questionKey: 's1:st', value: 'KS' }
    ], { cascadeWaitMs: 50 });
    expect(res.prefilledKeys).toContain('s1:co');
    expect(await page.evaluate(() => (window as unknown as { order: string[] }).order)).toEqual(['state', 'city', 'zip']);
  }, 15000);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/fill-phase.test.ts -t "fills State before City"`
Expected: FAIL (current rank fills `Postal Code` before `State`/`City`).

- [ ] **Step 3: Update `addressCascadeRank` and `addressHints` in `src/oracle/fill-phase.mjs`**

1. In `addressCascadeRank(field)`: return `3` for `region2` / `state` / `state/province`, `4` for `city`, `5` for `region1` / `county`, `6` for `postalcode` / `zip code` / `postal code`.
2. Build `addressHints` with `cityHint` (`rank === 4`), `countyHint` (`rank === 5`), and `stateHint` (`rank === 3`), and pass `{ ...options, hints: addressHints }` when `rank !== null && rank >= 3`.
3. Trigger `cascadeWaitMs` wait after `rank === 3` (`State`) and `rank === 4` (`City`) when any later address field (`r > rank`) remains.

- [ ] **Step 4: Run `test/fill-phase.test.ts` after Task 2 is also implemented**

Run: `corepack pnpm vitest run test/fill-phase.test.ts`
Expected: PASS.

---

### Task 2: Per-Question Query Cases, State Code/Name Evaluation, & `boundingBox` Guard

**Files:**
- Modify: `src/oracle/fill-controls.mjs:215-330`
- Modify: `src/oracle/browser-factory.mjs:230-245`
- Test: `test/fill-controls.test.ts`

**Interfaces:**
- Consumes: `hints: { cityHint?: string, countyHint?: string, stateHint?: string }`
- Produces: `US_STATE_MAP`, `buildComboQueries(field, value)`, updated `pickComboCandidate`, updated `commitCombo(page, locator, value, firstCountrySuggestion, humanPace, hints, field)`

- [ ] **Step 1: Write the failing tests in `test/fill-controls.test.ts`**

Add tests verifying:
1. `State` (`region2`) tries `"KS"`, sees 0 options, falls back to `"Kansas"`, and commits `"Kansas"`.
2. `City` (`city`) tries `"Overland Park, KS"`, sees 0 options, falls back to `"Overland Park"`, and commits `"Overland Park, Johnson, Kansas"`.
3. `pickComboCandidate` matches `", Kansas"` when `stateHint` is `"KS"`.

```ts
  it('tries US state alternate name (KS -> Kansas) and city firstToken fallback (Overland Park, KS -> Overland Park)', async () => {
    await page.setContent(`
      <input name="region2" role="combobox" aria-controls="st-grid" aria-expanded="false">
      <div id="st-grid" role="grid" class="cx-select__list" hidden></div>
      <input name="city" role="combobox" aria-controls="ci-grid" aria-expanded="false">
      <div id="ci-grid" role="grid" class="cx-select__list" hidden></div>
    `);
    await page.evaluate(() => {
      const st = document.querySelector('[name="region2"]') as HTMLInputElement;
      const stBox = document.querySelector('#st-grid') as HTMLElement;
      st.addEventListener('input', () => {
        stBox.hidden = false;
        stBox.innerHTML = st.value === 'Kansas' ? '<div role="gridcell" class="cx-select__list-item">Kansas</div>' : '';
        stBox.querySelector('.cx-select__list-item')?.addEventListener('click', () => {
          st.value = 'Kansas';
          st.setAttribute('aria-expanded', 'false');
          stBox.hidden = true;
        });
      });
      const ci = document.querySelector('[name="city"]') as HTMLInputElement;
      const ciBox = document.querySelector('#ci-grid') as HTMLElement;
      ci.addEventListener('input', () => {
        ciBox.hidden = false;
        ciBox.innerHTML = ci.value === 'Overland Park' ? '<div role="gridcell" class="cx-select__list-item">Overland Park, Johnson, Kansas</div>' : '';
        ciBox.querySelector('.cx-select__list-item')?.addEventListener('click', () => {
          ci.value = 'Overland Park';
          ci.setAttribute('aria-expanded', 'false');
          ciBox.hidden = true;
        });
      });
    });
    await fillControl(page, { ...field('select', '[name="region2"]'), name: 'region2', label: 'State *' }, 'KS', { humanPace: true });
    expect(await page.locator('[name="region2"]').inputValue()).toBe('Kansas');
    await fillControl(page, { ...field('select', '[name="city"]'), name: 'city', label: 'City *' }, 'Overland Park, KS', { humanPace: true, hints: { stateHint: 'KS' } });
    expect(await page.locator('[name="city"]').inputValue()).toBe('Overland Park');
  }, 15000);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/fill-controls.test.ts -t "tries US state alternate name"`
Expected: FAIL with `fill_combobox_uncommitted`.

- [ ] **Step 3: Implement query cases, state-name matching, and `boundingBox` timeout**

1. In `src/oracle/browser-factory.mjs` (`humanClick`): change `await locator.boundingBox()` to `await locator.boundingBox({ timeout: 5000 }).catch(() => null)`.
2. In `src/oracle/fill-controls.mjs`:
   - Add `US_STATE_MAP` (`{ AL: 'Alabama', ..., KS: 'Kansas', ..., WY: 'Wyoming' }`) and helper `expandStateForms(raw)` returning `[codeLower, fullNameLower]` when applicable.
   - Update `pickComboCandidate` so `stateHint` filters using all expanded forms (so `KS` matches `, kansas` and `, ks`), and optional `countyHint` narrows ties if `narrowed.length > 1`.
   - Add `buildComboQueries(field, value)` returning unique ordered queries:
     - For `State` (`region2` / `state`): `[value, altState]` (where `altState` maps `KS` ↔ `Kansas`).
     - For comma-separated values (`City`, `County`, `Postal Code`, etc.): `[value, firstToken]`.
   - In `commitCombo(..., field)` (passing `field` from `fillControl`): loop over `buildComboQueries(field, value)`:
     - `writeText(locator, query, humanPace)`, wait for `aria-busy !== 'true'`, wait up to `2500ms` for `allOptions.first().waitFor({ state: 'visible' })` (plus `2000ms` settle in `humanPace` before reading options).
     - If no options appear, `continue` to the next query case.
     - Evaluate visible `allOptions`: prefer exact match against any accepted query/state form (including `role="gridcell"` / `.cx-select__list-item`), else run `pickComboCandidate(candidates, firstToken, { ...hints, stateHint })`.
     - Click winning option with `clickComboOption` and verify `observed` against `acceptedLower` (`value`, `altState`, `firstToken`, or `${firstToken}, ...`).

- [ ] **Step 4: Run `test/fill-controls.test.ts` and `test/fill-phase.test.ts`**

Run: `corepack pnpm vitest run test/fill-controls.test.ts test/fill-phase.test.ts`
Expected: PASS (all tests in both files).

---

### Task 3: Full Verification Suite

**Files:**
- Verify: entire repository

- [ ] **Step 1: Run `corepack pnpm verify` (`BypassSandbox: true` for `test/viewer.test.ts`)**

Run: `corepack pnpm verify`
Expected: Exit code `0`; all 21 test files pass with `eslint`, `tsc`, `secretlint`, `check-docs`, and `check-tracked` clean.
