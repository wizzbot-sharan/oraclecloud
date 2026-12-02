Status: DRAFT

# Location Permission Deny & Prefilled Answer Handling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Suppress native Chrome geolocation/permission prompts across all Oracle browser sessions and skip equivalent prefilled base fields, inline links, and repeatable cards (both timeline tiles and standard `profile-item-form`/`oda-dialog` repeatables) without duplicating data or overwriting valid short-token comboboxes.

**Architecture:** Add `--deny-permission-prompts` and `permissions: []` to `createStealthContext` in `src/oracle/browser-factory.mjs`. Add a DOM-verified `isControlPrefilledEquivalent` helper in `src/oracle/fill-controls.mjs` (handling `input-row--filled`, `cx-multi-select` container text where `input.value === ""`, `"+1"` phone dialing codes, short-token/state-code comboboxes, `cx-select-pill-section--selected` / `aria-checked="true"` pills, and `input.input-row__hidden-control` checkboxes, while always uploading `file` inputs). Wire `prefilledKeys` tracking (recorded in both `prefilledKeys` and `filledKeys`) and section-scoped repeatable summary-card / `inline-links` deduplication into `src/oracle/fill-phase.mjs` and `scripts/oracle-fill-cli.mjs`.

**Tech Stack:** Node.js >=24 (ESM), Playwright, TypeScript JSDoc check (`tsc --noEmit`), Vitest, ESLint.

**Spec:** Owner interview decisions (`/grill-me`) and live headed Playwright MCP DOM audit of `job_413` (`eofe-82022`, sections `s1`–`s4`) + `job_414` permission prompt screenshot on 2026-12-01; project rules in `AGENTS.md` and `docs/TESTING.md`.

## Global Constraints

- Keep `Status: DRAFT` at the top of all new and modified source, test, and plan files (`node scripts/check-docs.mjs` & `node scripts/check-tracked.mjs` must pass).
- Never store real client PII, secrets, OTPs, or raw captures in repo files or tests (`secretlint "**/*"` must pass).
- Never click `Submit` in dry-run mode or auto-edit existing repeatable cards; if an incomplete prefilled card blocks `Next`, let `oracle_validation_blocked` stop and capture for review.
- Zero `eslint .` or `tsc --noEmit` errors and all `vitest run` suites passing (`corepack pnpm verify`).

## Review Focus

- **Native Chrome permission prompt (`Know your location`):** `createStealthContext` with `channel: 'chrome'` in headed mode must pass `--deny-permission-prompts` and `permissions: []` so geolocation prompts are silently denied without blocking page interaction.
- **Multi-select combobox (`cx-multi-select-input`) has `input.value === ""` when prefilled:** On live Oracle `job_413`, `<input class="cx-multi-select-input" role="combobox">` always reports `value: ""` even when `.input-row--filled` is set and the selected option is rendered in `.input-row` / `.cx-multi-select` text; `isControlPrefilledEquivalent` must read the container text rather than `inputValue()`.
- **Phone dialing code (`"+1"`) & State 2-letter code (`"WI"`) / City short token (`"Oak Creek"`):** On live Oracle `job_413`, phone country `input.value` is `"+1"`, `State *` is `"WI"`, and `City *` is `"Oak Creek"` (without county/state); `isControlPrefilledEquivalent` must recognize dialing-code, state-abbreviation, and `firstToken` equivalence, while still overwriting genuinely different values.
- **Zero-size styled checkboxes/radios/pills and `file` inputs:** `input.input-row__hidden-control[type="checkbox"]` has `visible: false` (`0x0` box) and radio pills use `aria-checked="true"` + `cx-select-pill-section--selected`; `isControlPrefilledEquivalent` must read native `.isChecked()` / pill attributes without visibility failures, and must always return `false` for `type: 'file'`.
- **Both timeline tiles and non-timeline repeatable cards (`profile-item-form` / `oda-dialog` / `inline-links`):** Live `job_413` renders timeline cards as `div[role="group"][data-profile-item-tile="true"].beautiful-timeline-item`, while standard sections use `.profile-item-summary`, `.apply-flow-profile-item`, `.profile-item-view`, or `[data-qa*="profile-item"]` under the group's heading; deduplication must work across all repeatable trigger types (`Add Experience`, `Add Education`, `Add Skill`, `Add Language`, `Add License`, `Add Link`) and skip preflight when all entries for a group are already present.

---

### Task 1: Suppress Native Chrome Permission Prompts in `createStealthContext`

**Files:**
- Modify: `src/oracle/browser-factory.mjs:97-111`
- Test: `test/browser-stealth.test.ts`

**Interfaces:**
- Produces: `createStealthContext(options)` launches Chrome/Chromium with `'--deny-permission-prompts'` in `args` and `permissions: []` in `contextOptions` for both `persistent: true` and `persistent: false`.

- [ ] **Step 1: Write the failing test in `test/browser-stealth.test.ts`**

```ts
it('denies geolocation permission prompts by default in stealth context', async () => {
  const session = await createStealthContext({ persistent: false, headless: true });
  try {
    const state = await session.page.evaluate(async () => {
      const status = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
      return status.state;
    });
    expect(state).not.toBe('granted');
    expect(state).toBe('denied');
  } finally {
    await session.close();
  }
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/browser-stealth.test.ts`
Expected: FAIL (`expected 'prompt' to be 'denied'`).

- [ ] **Step 3: Update `createStealthContext` in `src/oracle/browser-factory.mjs`**

Add `'--deny-permission-prompts'` to `args` and `permissions: []` to `contextOptions` in `createStealthContext` (`src/oracle/browser-factory.mjs:97-110`).

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/browser-stealth.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/browser-factory.mjs test/browser-stealth.test.ts
git commit -m "fix(oracle): deny browser permission prompts in stealth context"
```

---

### Task 2: DOM-Verified Control Prefill Equivalence Helper (`isControlPrefilledEquivalent`)

**Files:**
- Modify: `src/oracle/fill-controls.mjs` (extract `resolveControlLocator` shared with `fillControl`, add `US_STATE_ABBR` map + `isControlPrefilledEquivalent`)
- Test: `test/fill-controls.test.ts`

**Interfaces:**
- Produces:
  - `export async function isControlPrefilledEquivalent(page, field, value, options = {}): Promise<boolean>`
  - Equivalence rules grounded in live `job_413` DOM:
    - `input | text | email | tel | url | number | textarea`: `control.inputValue()` trimmed & case-insensitive equals `value.trim().toLowerCase()`.
    - `select` (single): `<select>` checks selected option text === `value.trim()` (case-insensitive); combobox checks `observed === value` OR `observed === firstToken` (before `,`) OR `value.startsWith(observed + ',')` OR US state 2-letter abbreviation ↔ full state name (e.g. `"WI"` ↔ `"Wisconsin"`), all trimmed, case-insensitive, non-empty.
    - `select` (`multiple: true`): `cx-multi-select-input` has `input.value === ""` when prefilled; reads the `.input-row` / `.cx-multi-select` container text (excluding label text) and checks that `.input-row` has `input-row--filled` (or selected chip text) AND contains every requested string in `value` (case-insensitive).
    - `phone`: `number` input digits (`replace(/\D/g, '')`) equal `value.number` digits, AND `country` input is non-empty and either matches `value.country` (full or `firstToken`), OR `observedCountry.startsWith('+')` and matches a dialing code in `value.country` (or `+1` when `value.country` is United States / US / Canada).
    - `checkbox`: `input.isChecked()` (on `.input-row__hidden-control` or direct checkbox) equals `Boolean(value)`.
    - `checkbox_group`: every `option` in `field.options` has `checkbox.isChecked() === value.includes(option)`.
    - `radio | radio_pills`: matching radio `.isChecked()` is `true`, OR matching `button.cx-select-pill-section[role="radio"]` has `aria-checked="true"` / `aria-pressed="true"` / `className.includes('cx-select-pill-section--selected')`.
    - `datepicker`: every expected part's current value (`input`/`select`) matches one of `datePartCandidates(part, value[part])` (case-insensitive).
    - `file` (or missing/ambiguous locator): always returns `false` (never skip file uploads).

- [ ] **Step 1: Write failing tests in `test/fill-controls.test.ts`**

Add `describe('isControlPrefilledEquivalent', ...)` covering:
1. Text input `"  Jane Doe "` vs `"jane doe"` → `true`; `"John"` vs `"jane doe"` → `false`.
2. Single combobox `City` (`"Oak Creek"` vs `"Oak Creek, Milwaukee, WI"`) and `State` (`"WI"` vs `"Wisconsin"`) → `true`; `"Dallas"` vs `"Oak Creek, Milwaukee, WI"` → `false`.
3. Multi-select combobox (`cx-multi-select-input` with `input.value === ""` inside `.input-row--filled` showing `"None of these apply to me"`) → `true` for `["None of these apply to me"]`, `false` for `["Other"]`.
4. Phone with `country` `"+1"` and `tel` `"(414) 334-7435"` vs `{ country: 'United States', number: '4143347435' }` → `true`; different digits → `false`.
5. Radio pill (`button.cx-select-pill-section[role="radio"][aria-checked="true"].cx-select-pill-section--selected`) `"No"` vs `"No"` → `true`; `"Yes"` → `false`.
6. Styled zero-size checkbox (`input.input-row__hidden-control[type="checkbox"]`) & `checkbox_group` → `true` when matching, `false` when differing.
7. Datepicker `{ month: '03', day: '15', year: '2022' }` showing `"March"`, `"15"`, `"2022"` → `true`.
8. File input → always `false`.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/fill-controls.test.ts`
Expected: FAIL (`isControlPrefilledEquivalent is not a function`).

- [ ] **Step 3: Implement `resolveControlLocator` and `isControlPrefilledEquivalent` in `src/oracle/fill-controls.mjs`**

Extract locator resolution from `fillControl` (`src/oracle/fill-controls.mjs:309-334`) into `resolveControlLocator(page, field, options)` so both `fillControl` and `isControlPrefilledEquivalent` share one locator path. Implement `isControlPrefilledEquivalent` with safe `.catch(() => false)` guards.

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/fill-controls.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/fill-controls.mjs test/fill-controls.test.ts
git commit -m "feat(oracle): add DOM-verified control prefill equivalence check"
```

---

### Task 3: Base/Conditional Prefill Skipping & `prefilledKeys` Reporting

**Files:**
- Modify: `src/oracle/fill-phase.mjs:221-278,313-319`
- Modify: `scripts/oracle-fill-cli.mjs:27-40,145`
- Test: `test/fill-phase.test.ts`, `test/oracle-fill-cli.test.ts`

**Interfaces:**
- Consumes: `isControlPrefilledEquivalent` from `src/oracle/fill-controls.mjs`.
- Produces: `dryRunFillCurrentSection` returns `{ filledKeys, prefilledKeys, unmappedLive, skippedKeys }` where every skipped equivalent prefilled key is pushed to **both** `prefilledKeys` and `filledKeys`. `runDryRunOnPage` records `sectionReport.prefilledKeys` (default `[]`).

- [ ] **Step 1: Write failing tests in `test/fill-phase.test.ts` and `test/oracle-fill-cli.test.ts`**

1. In `test/fill-phase.test.ts`: Prefilled text field `"Jane"` + prefilled combobox `"Oak Creek"` (answer `"Oak Creek, Milwaukee, WI"`) + prefilled `cx-select-pill-section--selected` `"No"` + mismatched text field `"OldLast"` (answer `"NewLast"`): `result.prefilledKeys` equals `['s1:f1', 's1:f2', 's1:f3']`, `result.filledKeys` equals `['s1:f1', 's1:f2', 's1:f3', 's1:f4']`, `"Oak Creek"` is not cleared/re-typed, and `"OldLast"` is overwritten to `"NewLast"`.
2. In `test/oracle-fill-cli.test.ts`: `sectionReport.prefilledKeys` is populated from `dryRunFillCurrentSection` result.

- [ ] **Step 2: Run tests to verify they fail**

Run: `corepack pnpm vitest run test/fill-phase.test.ts test/oracle-fill-cli.test.ts`
Expected: FAIL (`result.prefilledKeys` is `undefined`).

- [ ] **Step 3: Update `src/oracle/fill-phase.mjs` and `scripts/oracle-fill-cli.mjs`**

1. In `dryRunFillCurrentSection` (`src/oracle/fill-phase.mjs`), initialize `const prefilledKeys = []`.
2. In `baseActions` and `conditional` loops, call `await isControlPrefilledEquivalent(page, field, action.value, options)` before `writeAnswer`; if `true`, push `action.questionKey` to both `prefilledKeys` and `filledKeys` and `continue`. Preserve the `rank >= 4` (`City`/`County`/`State`) non-empty cascade skip (also pushing to `prefilledKeys` and `filledKeys`).
3. Return `prefilledKeys` from `dryRunFillCurrentSection`.
4. In `scripts/oracle-fill-cli.mjs`, add `prefilledKeys: []` to `sectionReport`, assign `sectionReport.prefilledKeys = result.prefilledKeys || []`, and include `prefilled ${section.prefilledKeys.length}` in the section log line.

- [ ] **Step 4: Run tests to verify they pass**

Run: `corepack pnpm vitest run test/fill-phase.test.ts test/oracle-fill-cli.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/fill-phase.mjs scripts/oracle-fill-cli.mjs test/fill-phase.test.ts test/oracle-fill-cli.test.ts
git commit -m "feat(oracle): skip equivalent prefilled base fields and report prefilledKeys"
```

---

### Task 4: Universal Repeatable Summary-Card & `inline-links` Deduplication

**Files:**
- Modify: `src/oracle/fill-phase.mjs:182-220,279-312`
- Test: `test/fill-phase.test.ts`

**Interfaces:**
- Produces:
  - Helper `extractExistingRepeaterCards(page, group, trigger): Promise<string[]>` scoped to the nearest visible section/block container (`.apply-flow-block, .apply-flow-section, [role="region"], section`) holding `trigger` (falling back to heading-scoped siblings when no block wrapper exists). Collects normalized visible card texts across **all** Oracle repeatable card patterns:
    - Timeline tiles: `[data-profile-item-tile="true"]`, `.beautiful-timeline-item`
    - Standard profile-item / ODA cards (Experience, Education, Skill, Language, License): `.profile-item-summary`, `.apply-flow-profile-item`, `.profile-item-view`, `[data-qa*="profile-item"]`, and non-form `role="group"` / `li` items inside `.profile-items` / `.profile-item-list` (excluding `.profile-item-content` edit forms and `Add ...` buttons).
  - Helper `entryIdentityTokens(entry): string[]` extracting normalized non-empty answer strings for key identity fields (`/title|role|position|company|employer|organization/i` for Experience; `/school|institution|university|college|degree|major|field of study/i` for Education; fallback for Skill/Language/License: all non-date `text`/`select` answers in the entry).
  - Helper `isRepeaterEntryPrefilled(cards, entry): boolean` returning `true` when `tokens.length > 0` and at least one existing card contains **all** normalized tokens (ignoring `"Unnamed Job Title"` placeholder cards).
  - For `inline-links`, reads all existing visible `input[type="url"][name^="siteLink-"]` values; skips any `linkEntry` whose URL already exists (recording in `prefilledKeys` + `filledKeys`) and fills remaining missing URLs into empty `siteLink-*` inputs before clicking `Add Link`.

- [ ] **Step 1: Write failing tests in `test/fill-phase.test.ts`**

Add tests covering:
1. **Timeline Experience card already prefilled (`[data-profile-item-tile="true"].beautiful-timeline-item`):** Existing tile `"Software Developer Tartan Supply Company From January 2026 to No date provided"` + `"Unnamed Job Title"` placeholder tile; second entry `"Intern"` / `"Beta Inc"` is missing. Only `"Intern"` / `"Beta Inc"` is added; `"Software Developer"` keys are recorded in `prefilledKeys` and `filledKeys`.
2. **Non-timeline repeatable (`profile-item-form` / `oda-dialog` License/Skill/Education):** Section has `.profile-item-summary` card `"AWS Solutions Architect"` under `Add License/Certificate`; `dryRunFillCurrentSection` skips preflight and never clicks `Add License/Certificate` when all entries match.
3. **Two repeatable groups under different headings in the same section:** `"Previous license"` has `"Cert A"` prefilled; `"Current license"` does not; `"Cert A"` under `"Previous license"` does not suppress adding `"Cert A"` under `"Current license"`.
4. **Partial `inline-links` prefill:** `siteLink-1` already has `"https://linkedin.com/in/test"`, and answers have `"https://linkedin.com/in/test"` + `"https://github.com/test"`. First is recorded in `prefilledKeys`/`filledKeys`, `Add Link` is clicked once, and `"https://github.com/test"` is written to `siteLink-2`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `corepack pnpm vitest run test/fill-phase.test.ts`
Expected: FAIL (duplicate `Add Experience` / `Add License/Certificate` clicks and overwritten `siteLink-1`).

- [ ] **Step 3: Implement universal card extraction, `entryIdentityTokens`, and `inline-links` deduplication in `src/oracle/fill-phase.mjs`**

1. Add `extractExistingRepeaterCards(page, group, trigger)`, `entryIdentityTokens(entry)`, and `isRepeaterEntryPrefilled(cards, entry)` in `src/oracle/fill-phase.mjs`.
2. Group `entries` by `group.key`, locate each group's trigger once to extract existing cards under that group's container/heading, and partition into `pendingEntries` vs prefilled entries (recording prefilled `questionKey`s in `prefilledKeys` and `filledKeys`).
3. Build `uniqueGroupEntries` for the 2-pass preflight from `pendingEntries` only (so groups with 0 pending entries skip preflight completely), and iterate `pendingEntries` for the write loop.
4. Update the `linkEntries` loop to read existing visible `input[type="url"][name^="siteLink-"]` values, skip already-present URLs into `prefilledKeys` + `filledKeys`, and fill remaining URLs into empty `siteLink-*` slots before clicking `Add Link`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `corepack pnpm vitest run test/fill-phase.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/fill-phase.mjs test/fill-phase.test.ts
git commit -m "feat(oracle): deduplicate prefilled timeline, profile-item, and link repeatables"
```

---

### Task 5: Full Verification Gate & Live Verification

**Files:**
- Modify: `tasks/004-manual-test-fill.md` (append handoff note after verification)

- [ ] **Step 1: Run full verification suite**

Run: `corepack pnpm verify`
Expected: `eslint .`, `tsc --noEmit`, all `vitest run` tests, `secretlint "**/*"`, `check-docs.mjs`, and `check-tracked.mjs` exit 0.

- [ ] **Step 2: Live dry-run verification (owner-executed)**

Owner runs `corepack pnpm fill:dry-run` on `job_414` and `job_413` with `--headed` to confirm:
1. No Chrome `"Know your location"` permission popup appears.
2. Prefilled base fields (`cx-multi-select-input`, `"+1"` phone, short-token `City`/`State`, `cx-select-pill-section--selected` pills) and prefilled repeatable cards/links are skipped cleanly without duplicates.
3. Capture and report show `submit_visible` (or exact blocker if any new control appears).
