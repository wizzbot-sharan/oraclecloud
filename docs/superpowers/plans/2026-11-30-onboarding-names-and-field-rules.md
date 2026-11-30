Status: DRAFT

# Onboarding Names and Extensible Tier 1 Field Rules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Source `firstName`, `middleName`, and `lastName` from `client_onboarding_details` (composing `fullName` as `First Middle Last`) and add an extensible Tier 1 field-rules module starting with `Preferred First Name` → `firstName`.

**Architecture:** `client-aggregator.mjs` prioritizes onboarding profile columns (`first_name`, `middle_name`, `last_name`) over `resume_parsed` and constructs `fullName` from the non-empty parts so E-Signature `Full Name` always matches `First + Middle + Last`. `field-rules.mjs` holds declarative label-to-candidate rules checked by `resolveStandardField()` in `deterministic-mapper.mjs` for required fields, making future required-field additions one-line entries.

**Tech Stack:** Node.js >=24, ESM (`.mjs`), Vitest, TypeScript (`tsc --noEmit` via JSDoc), ESLint, Secretlint.

**Spec:** Owner requirements confirmed in session on 2026-11-30 (`AWL-33095` / `job_414` `s1:f22` `Preferred First Name` and `Full Name` consistency).

## Global Constraints

- Node.js `>=24`, `corepack pnpm`, ESM `.mjs` source files with JSDoc types.
- `corepack pnpm verify` (`eslint .`, `tsc --noEmit`, `vitest run`, `secretlint "**/*"`, `node scripts/check-docs.mjs`, `node scripts/check-tracked.mjs`) must pass.
- Never place real secrets, client records, OTPs, or raw artifacts in the repo, test fixtures, or logs (`AGENTS.md`).
- Only `required` fields (and `Upload Resume`) are resolved in `deterministic-mapper.mjs` (`ADR-025`).

## Review Focus

- Onboarding `first_name` / `middle_name` / `last_name` differ from `resume_parsed`: `aggregateCandidate()` must prefer onboarding values and compose `fullName` with `middleName` included.
- Onboarding `middle_name` is blank/null: `fullName` must be `"First Last"` with no double spaces.
- Onboarding `first_name` / `last_name` are missing/blank: `aggregateCandidate()` must fall back cleanly to `resume_parsed.first_name` / `resume_parsed.last_name`.
- `Preferred First Name` (`required: true`): must resolve to `candidate.identity.firstName` in Tier 1 (`source: 'tier1_field_rule'`) without calling Tier 3 Claude.
- `Preferred First Name` (`required: false`): must still be skipped by `processField()` per `ADR-025`.

---

### Task 1: Source identity names from `client_onboarding_details` and compose `fullName`

**Files:**
- Modify: `src/resolution/client-aggregator.mjs:39-44`
- Test: `test/resolution/client-aggregator.test.ts`

**Interfaces:**
- Consumes: `{ resumeParsed, clientOnboarding, clientProfile, clientAdditionalInfo }`.
- Produces: `candidate.identity` with `{ firstName: string, middleName: string, lastName: string, fullName: string, email: string, phone: { country: string, number: string } }` where `fullName === [firstName, middleName, lastName].filter(Boolean).join(' ')`.

- [ ] **Step 1: Write failing tests in `test/resolution/client-aggregator.test.ts`**

Add tests verifying:
1. When `clientOnboarding` has `first_name: ' Jordan'`, `middle_name: 'Lee'`, `last_name: 'Taylor'` and `resumeParsed` has different names (`'Alex'`, `'Morgan'`, `'Alex M.'`), `candidate.identity` returns `firstName: 'Jordan'`, `middleName: 'Lee'`, `lastName: 'Taylor'`, and `fullName: 'Jordan Lee Taylor'`.
2. When `middle_name` is `null` or `''`, `fullName` is `'Jordan Taylor'` (single space, no trailing/double spaces).
3. When `clientOnboarding` omits `first_name` / `last_name`, `aggregateCandidate` falls back to `resumeParsed.first_name` / `resumeParsed.last_name`.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm test test/resolution/client-aggregator.test.ts`
Expected: FAIL because `client-aggregator.mjs` currently reads `firstName` and `lastName` from `resumeParsed` and does not include `middleName` in `fullName`.

- [ ] **Step 3: Update `aggregateCandidate` in `src/resolution/client-aggregator.mjs`**

Replace lines 39–43 so `firstName = cleanText(profile.first_name) || cleanText(resumeParsed.first_name) || ''`, `middleName = cleanText(profile.middle_name) || ''`, `lastName = cleanText(profile.last_name) || cleanText(resumeParsed.last_name) || ''`, and `fullName = [firstName, middleName, lastName].filter(Boolean).join(' ') || cleanText(resumeParsed.full_name) || ''`. Update the file's JSDoc header comment on line 15 to reflect onboarding-first name resolution.

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm test test/resolution/client-aggregator.test.ts`
Expected: PASS (all tests in `client-aggregator.test.ts` green).

- [ ] **Step 5: Commit**

```bash
git add src/resolution/client-aggregator.mjs test/resolution/client-aggregator.test.ts
git commit -m "fix(resolution): prefer onboarding first/middle/last names and compose fullName"
```

---

### Task 2: Add extensible `field-rules.mjs` and map `Preferred First Name`

**Files:**
- Create: `src/resolution/field-rules.mjs`
- Modify: `src/resolution/deterministic-mapper.mjs:260-285`
- Test: `test/resolution/deterministic-mapper.test.ts`

**Interfaces:**
- Consumes: `labelNorm: string`, `field: any`, `candidate: any`, `location: any`.
- Produces: `resolveFieldRule(labelNorm, field, candidate, location) -> { value: any, source: string } | null` exported from `src/resolution/field-rules.mjs`.

- [ ] **Step 1: Write failing tests in `test/resolution/deterministic-mapper.test.ts`**

Add tests verifying:
1. Required `Preferred First Name` (`type: 'input'`, `required: true`) resolves to `candidate.identity.firstName` with `source: 'tier1_field_rule'`.
2. Optional `Preferred First Name` (`type: 'input'`, `required: false`) is NOT resolved and NOT added to `unresolvedQuestions`.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm test test/resolution/deterministic-mapper.test.ts`
Expected: FAIL because `Preferred First Name` is currently pushed to `unresolvedQuestions` instead of `resolvedAnswers`.

- [ ] **Step 3: Create `src/resolution/field-rules.mjs` and wire into `src/resolution/deterministic-mapper.mjs`**

1. Create `src/resolution/field-rules.mjs` with a declarative `FIELD_RULES` table (starting with `{ match: (labelNorm) => labelNorm === 'preferred first name' || labelNorm === 'preferred name', resolve: (candidate) => candidate.identity?.firstName || null }`) and export `resolveFieldRule(labelNorm, field, candidate, location)`.
2. In `src/resolution/deterministic-mapper.mjs`, call `resolveFieldRule(labelNorm, field, candidate, location)` inside `resolveStandardField()` if no earlier built-in rule matched.

- [ ] **Step 4: Run tests and full verification suite**

Run: `corepack pnpm test test/resolution/deterministic-mapper.test.ts && corepack pnpm verify`
Expected: PASS — all tests, lint, typecheck, secretlint, doc checks, and tracked-path checks pass.

- [ ] **Step 5: Commit**

```bash
git add src/resolution/field-rules.mjs src/resolution/deterministic-mapper.mjs test/resolution/deterministic-mapper.test.ts
git commit -m "feat(resolution): add extensible field-rules.mjs and map Preferred First Name"
```

---

## Self-Review

1. **Spec coverage:** Onboarding-first `firstName`/`middleName`/`lastName` + composed `fullName` -> Task 1. Extensible Tier 1 rules file + `Preferred First Name` -> firstName -> Task 2.
2. **Step scan:** Every step specifies exact files, signatures, test assertions, and commands.
3. **Type consistency:** `resolveFieldRule(labelNorm, field, candidate, location)` and `candidate.identity` fields match across both tasks.
4. **Review Focus:** All 5 edge cases have explicit tests in Tasks 1 and 2.
5. **Proportion:** Minimal 2-task plan focused on the exact 3 source files and 2 test files.
