Status: DRAFT

# Targeted Conditional Probing Implementation Plan

**Goal:** Capture conditional follow-up fields triggered by non-Yes/No radio groups and small screening `select` dropdowns in `src/oracle/scan-phase.mjs`, using a `1000ms` settle wait per probed option without slowing down scans on address, EEO, or large searchable comboboxes.

**Tech stack:** Node ESM, Playwright, Vitest.

**Spec:** Owner direction in chat, 2026-12-07; `tasks/002-oracle-form-scan.md`.

**Approval:** Plan created for owner review on 2026-12-07. Implementation approval is pending.

## Constraints

- Wait `1000ms` after each probed option click so dynamically rendered conditional fields have time to mount before diffing `extractVisibleFields(page)`.
- Skip fields that do not branch into screening questions:
  - Address/geo fields (`ADDRESS_FIELD_NAMES`, `ADDRESS_LABEL_RE`, `.geo-hierarchy-form-element`)
  - Phone country codes (`country-codes-dropdown*`, `.phone-row`)
  - Datepickers
  - Multi-selects (`multiple === true`)
  - Large dropdowns (`options.length > 10` or `options === undefined`)
  - Personal title pickers (`Doctor|Miss|Mr.|Mrs.`) and EEO/Demographic/Veteran/Disability questions
- Always restore the previous selection (or clear/close via `Escape` / clear button if initially empty) before moving to the next field.
- No database migration, resolver change, or live submission (`DRY_FILL=true`).

## Proposed Change Set

1. **`src/oracle/scan-phase.mjs`**
   - Update `extractConditionalTrees(page)` to use `1000ms` settle waits and support non-Yes/No radio/pill groups (`2..5` options, skipping title pickers and EEO/Demographic prompts):
     - Keep existing `Yes`/`No` probing behavior intact.
     - For non-Yes/No radio groups (`2..5` options), establish a baseline (clicking an unselected neutral option if needed, or diffing against the initial state) and probe candidate options, recording any newly revealed non-radio fields under `ConditionalBranch`.
   - Add `extractSelectConditionals(page, fields)` (called in `scanCurrentSection` right after `populateComboboxOptions` and `extractConditionalTrees`):
     - Filter `fields` to `type === 'select'`, `!field.multiple`, `Array.isArray(field.options) && field.options.length >= 2 && field.options.length <= 10`, not address/phone/EEO.
     - Select trigger options matching `/^(yes|other|please specify|employee referral|referral|former|current|i have)/i` (or up to 4 options if `options.length <= 4`).
     - Open the combobox, click the candidate option, wait `1000ms`, diff `extractVisibleFields(page)`, record any newly revealed fields in `conditionalBranches`, and restore the previous value or clear the input.
   - Merge `selectBranches` into `conditionalBranches` in `scanCurrentSection` and remove any `initiallyActive` revealed fields from `baseFields`.

2. **`test/oracle-scan-phase.test.ts`**
   - Add synthetic Playwright tests for:
     - Non-Yes/No radio group (`Employee Referral` / `Job Board` / `Other`) revealing a follow-up field on `Other`, with restore.
     - Small screening `select` dropdown revealing a follow-up field on `Other (Please Specify)`, with restore.
     - Skipping EEO/Demographic, address, multi-select, and `>10`-option dropdowns without opening them during conditional probing.

3. **`tasks/002-oracle-form-scan.md`**
   - Record approved scope and verification results once implemented.

## Verification & Rollback

- **Focused checks:**
  - `corepack pnpm test test/oracle-scan-phase.test.ts`
  - `corepack pnpm lint && corepack pnpm typecheck && corepack pnpm secrets && corepack pnpm docs:check`
- **Rollback:** Isolated to `src/oracle/scan-phase.mjs` and `test/oracle-scan-phase.test.ts`; revert with `git checkout -- <files>`.
