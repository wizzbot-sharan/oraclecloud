Status: DRAFT

# Searchable 500-Option Comboboxes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Skip optional `>= 500`-option Oracle searchable comboboxes during resolution, allow required `>= 500`-option comboboxes to resolve through Tier 1–3/dashboard review, and save them without failing closed-enum validation.

**Architecture:** Oracle JET virtualizes large searchable comboboxes (such as `School` and `License or Certificate`) to the first 500 alphabetical options until typed into. We treat `select` fields with `options.length >= 500` as open searchable comboboxes rather than closed enums in both `deterministic-mapper.mjs` (skipping when `required !== true`) and `test-answer-store.mjs` (skipping strict `options.includes(value)`), while `fill-controls.mjs` already types and commits single `select` values via `commitCombo` and `oracle-fill-cli.mjs` captures a screenshot and pauses on mismatch.

**Tech Stack:** Node.js >=24, ESM (`.mjs`), Vitest, TypeScript (`tsc --noEmit` via JSDoc), ESLint, Secretlint.

**Spec:** Owner requirements confirmed in session on 2026-11-30 (`AWL-33095` / `job_414` `invalid_choice` diagnosis) and `ADR-025` (required question scope).

## Global Constraints

- Node.js `>=24`, `corepack pnpm` (`pnpm@12.21.0`), ESM `.mjs` source files with JSDoc types.
- `corepack pnpm verify` (`eslint .`, `tsc --noEmit`, `vitest run`, `secretlint "**/*"`, `node scripts/check-docs.mjs`, `node scripts/check-tracked.mjs`) must pass after changes.
- Never place real secrets, client records, OTPs, or raw artifacts in the repo, test fixtures, or logs (`AGENTS.md`).
- Optional repeatable sections (e.g. `Licenses & Certificates`) remain unpopulated by `deterministic-mapper.mjs` even if sub-fields inside them are marked `required: true`.
- `fill-controls.mjs` must never click Submit; on combobox mismatch, `oracle-fill-cli.mjs` captures a screenshot and pauses the attempt.

## Review Focus

- Optional `>= 500`-option repeatable sub-field (e.g. `School` with `required: false`, `options.length === 500`): must be skipped by `mapDeterministicFacts` so no answer is emitted or saved.
- Required `>= 500`-option repeatable sub-field in an active repeatable (`Education` / `Experience`) where Tier 1 finds a value not in the first 500 options: must resolve, pass `store.save()`, and preserve `entryKey`.
- Required `>= 500`-option repeatable sub-field where Tier 1 returns `null`: must route to `unresolvedQuestions` with `entryKey` preserved through `resolveApplicationPipeline` so `store.save()` never throws `invalid_entry_key` if Tier 2/3 resolves it.
- Empty or whitespace-only string for a `>= 500`-option `select` in `store.save()`: must still throw `invalid_choice`.
- Standard `< 500`-option `select` / `radio` / `radio_pills` with an out-of-list value in `store.save()`: must still throw `invalid_choice`.

---

### Task 1: Skip optional `>= 500`-option comboboxes and route required unresolved repeatable sub-fields

**Files:**
- Modify: `src/resolution/deterministic-mapper.mjs:408-493`
- Modify: `src/resolution/resolve-pipeline.mjs:46-88`
- Test: `test/resolution/deterministic-mapper.test.ts`
- Test: `test/resolution/resolve-pipeline.test.ts`

**Interfaces:**
- Consumes: `scanMap` sections (`fields`, `conditionalBranches`, `repeatableGroups`), `candidate`, `location`.
- Produces: `mapDeterministicFacts(scanMap, candidate, location) -> { resolvedAnswers: Array<{ questionKey: string, entryKey?: string, value: any, source: string, confidence: number }>, unresolvedQuestions: Array<any> }` where `unresolvedQuestions` entries from repeatables carry `entryKey`. `resolveApplicationPipeline` preserves `entryKey` from `remainingAfterTier2` / `remainingUnresolved` onto Tier 2 and Tier 3 answers.

- [ ] **Step 1: Write failing tests in `test/resolution/deterministic-mapper.test.ts` and `test/resolution/resolve-pipeline.test.ts`**

Add tests in `test/resolution/deterministic-mapper.test.ts`:
- `skips optional >=500-option repeatable subfields like School`: an Education repeatable with `School` (`type: 'select'`, `required: false`, `options: Array.from({ length: 500 }, (_, i) => \`Opt \${i}\`)`) and `Degree` (`type: 'select'`, `required: true`, `options: ["Bachelor's Degree"]`) resolves `Degree` and omits `School` from both `resolvedAnswers` and `unresolvedQuestions`.
- `resolves required >=500-option repeatable subfields and routes missing ones to unresolvedQuestions with entryKey`: when `School` has `required: true` and `options.length === 500`:
  - if `candidate.education[0].school` is `'University of Texas'`, `resolvedAnswers` includes `{ questionKey: 's1:r3:f4', entryKey: 'edu-1', value: 'University of Texas' }`.
  - if `candidate.education[0].school` is empty/missing, `unresolvedQuestions` includes the `School` field with `entryKey: 'edu-1'`.

Add test in `test/resolution/resolve-pipeline.test.ts`:
- `preserves entryKey when Tier 3 resolves a required >=500-option repeatable subfield`: mock `aiOptions.mockResponse` returning `[{ questionKey: 's1:r3:f4', answer: 'University of Texas', confidence: 0.95 }]` for a required 500-option `School` field with `candidate.education[0].school = null`, and assert `result.answers` contains `{ questionKey: 's1:r3:f4', entryKey: 'edu-1', value: 'University of Texas' }`.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `corepack pnpm test test/resolution/deterministic-mapper.test.ts test/resolution/resolve-pipeline.test.ts`
Expected: FAIL because `School` (`required: false`, `options.length === 500`) is currently resolved, and `unresolvedQuestions` / Tier 2–3 do not preserve `entryKey` for required repeatable sub-fields.

- [ ] **Step 3: Implement the gating in `src/resolution/deterministic-mapper.mjs` and `entryKey` preservation in `src/resolution/resolve-pipeline.mjs`**

1. In `src/resolution/deterministic-mapper.mjs`, add a small helper `isOptionalTruncatedSelect(field)`:
   `return field?.type === 'select' && Array.isArray(field.options) && field.options.length >= 500 && field.required !== true;`
2. In `mapDeterministicFacts` (`src/resolution/deterministic-mapper.mjs`):
   - In the `isExperience` and `isEducation` loops over `group.subFields`:
     - If `isOptionalTruncatedSelect(subField)`, `continue`.
     - If `val !== null && val !== undefined`, push to `resolvedAnswers` as before.
     - Else if `subField.required === true && Array.isArray(subField.options) && subField.options.length >= 500`, push `{ ...subField, entryKey: item.entryKey }` to `unresolvedQuestions`.
   - In `processField(field)`: if `isOptionalTruncatedSelect(field)`, return early (already guarded by `!field.required && !isResumeUpload`, and this ensures even future exceptions don't resolve optional 500-option selects).
3. In `src/resolution/resolve-pipeline.mjs`:
   - Build a `Map<string, string>` of `questionKey -> entryKey` from `tier1.unresolvedQuestions` (for items that have `entryKey`), and attach `entryKey` onto matching `tier2Answers` / `tier3Answers` when assembling `allResolved` if `item.entryKey` is not already set.

- [ ] **Step 4: Run tests to verify they pass**

Run: `corepack pnpm test test/resolution/deterministic-mapper.test.ts test/resolution/resolve-pipeline.test.ts`
Expected: PASS (all tests in both files green).

- [ ] **Step 5: Commit**

```bash
git add src/resolution/deterministic-mapper.mjs src/resolution/resolve-pipeline.mjs test/resolution/deterministic-mapper.test.ts test/resolution/resolve-pipeline.test.ts
git commit -m "fix(resolution): skip optional 500-option selects and preserve repeatable entryKey"
```

---

### Task 2: Allow `>= 500`-option `select` answers in `test-answer-store.mjs`

**Files:**
- Modify: `src/oracle/test-answer-store.mjs:80-87`
- Test: `test/test-answer-store.test.ts`

**Interfaces:**
- Consumes: `scanMap` field definitions (`type`, `multiple`, `options`) and `input.answers`.
- Produces: `createTestAnswerStore(...).save(input)` accepts any non-empty string (or non-empty array of unique non-empty strings for `multiple: true`) when `field.type === 'select'` and `field.options.length >= 500`, while keeping strict `field.options.includes(...)` checks for `< 500` options and `radio`/`radio_pills`/`checkbox_group`.

- [ ] **Step 1: Write failing tests in `test/test-answer-store.test.ts`**

Add tests in `test/test-answer-store.test.ts`:
- `allows non-empty string outside 500-option truncated select list`: `store.save(...)` succeeds when a `select` field has 500 `options` (`Opt 0`..`Opt 499`) and `answer.value` is `'University of Texas'`.
- `rejects empty string on 500-option select`: `store.save(...)` throws `invalid_choice` when `answer.value` is `'   '`.
- `still rejects out-of-list value on <500-option select`: `store.save(...)` throws `invalid_choice` when a `select` field has 12 `options` and `answer.value` is `'Not In List'`.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm test test/test-answer-store.test.ts`
Expected: FAIL with `invalid_choice` on the 500-option `select` test.

- [ ] **Step 3: Update `src/oracle/test-answer-store.mjs` lines 82-87**

Define `const isTruncatedSelect = field.type === 'select' && Array.isArray(field.options) && field.options.length >= 500;` and skip `!field.options.includes(...)` when `isTruncatedSelect` is `true` (retaining non-empty string validation for single-select and non-empty unique non-empty string array validation for multi-select).

- [ ] **Step 4: Run test and full verification suite**

Run: `corepack pnpm test test/test-answer-store.test.ts && corepack pnpm verify`
Expected: PASS — all unit tests, `eslint`, `tsc --noEmit`, `secretlint`, `docs:check`, and `paths:check` pass.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/test-answer-store.mjs test/test-answer-store.test.ts
git commit -m "fix(store): treat >=500-option select fields as searchable comboboxes"
```

---

## Self-Review

1. **Spec coverage:**
   - Optional repeatables (e.g., Licenses) remain untouched -> verified in Global Constraints & Task 1.
   - Optional `>= 500`-option fields (e.g., `School` with `required: false`) are skipped -> Task 1.
   - Required `>= 500`-option fields resolve through Tier 1–3 / dashboard review and save cleanly -> Tasks 1 & 2.
   - Dynamic typing + screenshot-on-mismatch during fill -> already handled by `fill-controls.mjs` (`commitCombo`) and `oracle-fill-cli.mjs` (`saveCapture`), no code change needed.
2. **Step scan:** Every step names exact files, functions, test names, assertions, and verification commands.
3. **Type consistency:** `entryKey` and `isOptionalTruncatedSelect` / `isTruncatedSelect` are consistent across tasks.
4. **Review Focus:** All 5 edge cases are covered by explicit tests in Tasks 1 and 2.
5. **Proportion:** Concise, focused on the 3 modified files and their test suites.
