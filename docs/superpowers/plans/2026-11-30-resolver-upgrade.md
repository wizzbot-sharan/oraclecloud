Status: DRAFT

# Resolver Upgrade Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the 4-tier answer resolution pipeline to read `public.client_onboarding_details` (69-column scope), gate conditional branches by parent answer, prevent label-collision and grammar-mismatch errors across all base and repeatable fields, support `multiple: true` selects and 2-part datepickers, and align `ANTHROPIC_MODEL` to `claude-haiku-5-5`.

**Architecture:** `resolve-cli.mjs` loads one unified row from `public.client_onboarding_details` (with backward-compatible fallback to `clientProfile`/`clientAdditionalInfo` in synthetic callers), `client-aggregator.mjs` builds a 69-column normalized candidate model while keeping `resume_parsed` authoritative per ADR-014, and Tiers 1–3 (`deterministic-mapper.mjs`, `bank-matcher.mjs`, `ai-resolver.mjs`) use a shared canonical question normalizer, scope-aware disambiguators, and strict option/type validation before saving to `test-answer-store.mjs`.

**Tech Stack:** Node.js ESM (`.mjs`), TypeScript (`tsc --noEmit` JSDoc check), Vitest, ESLint, PostgreSQL (`pg`), Anthropic Messages API (`claude-haiku-5-5`).

**Spec:** [tasks/005-answer-resolution-pipeline.md](../../../tasks/005-answer-resolution-pipeline.md), [sql/001_create_client_onboarding_details.sql](../../../sql/001_create_client_onboarding_details.sql), [docs/ANSWER_RESOLUTION.md](../../ANSWER_RESOLUTION.md)

## Global Constraints

- `Status: DRAFT` on line 1 of every markdown file; `STATE.md` keeps pointer on line 1, `Status: DRAFT` on line 2, `<= 60` lines.
- `resume_parsed` is authoritative for `first_name`, `last_name`, `full_name`, `email`, `phone`, `work_experience`, `education`, `skills`, `certifications` (ADR-014); location is strictly excluded from `resume_parsed`.
- Default AI model is `claude-haiku-5-5` everywhere (remove `claude-3-5-sonnet-20241022` fallback); Tier 3 confidence cutoff is `0.70`.
- Keep `date_of_birth`, `religion`, redundant personal email/phone duplicates, and operational columns (`exclude_companies`, `metadata`, `raw_payload`, `filled_by_ca`, `created_at`, `synced_at`, `has_alternates_available`) out of Tier 3 prompts.
- Global submission gate remains locked; zero real client PII or secrets in repo files, fixtures, or logs.

## Review Focus

- **Compound-noun collisions across base and repeatable fields:** `Employer City` / `Employer Country` must never match `item.employer`; `Address Line 2` must never match `Address Line 1`; `Email` in `Supervisor Email` must not match candidate `email`. Pinned in Task 3.
- **Conditional branch gating when `parentQuestionKey` is a label:** Scanned `FormMap`s store `branch.parentQuestionKey` as the parent question's label string (e.g. `job_12`), not `s1:f4`; matching must check both `field.key` and `field.label`, and omit `revealedFields` when parent resolves to `No`. Pinned in Task 3.
- **2-part (`month`/`year`) vs 3-part (`month`/`day`/`year`) datepickers:** `parseDateParts()` and `test-answer-store.mjs` must emit and validate only the parts listed in `field.parts` (defaulting to 3 parts when `field.parts` is absent). Pinned in Tasks 3 & 6.
- **`select` with `multiple: true` (`string[]`):** Multi-select fields (e.g. `job_413` `s2:f15`) must accept/reconcile arrays of valid `field.options` across Tier 1, Tier 2, Tier 3, and `test-answer-store.mjs`, rejecting any non-option item. Pinned in Tasks 3, 4, 5, & 6.
- **Tier 2 grammar normalization & cross-employer/type safety:** Light grammar differences (punctuation, filler words like `please`/`for this role`) should match in `bank-matcher.mjs`, while incompatible `field.type` or differing company names in company-specific questions must be rejected. Pinned in Task 4.

---

### Task 1: Single-Table DB Read & Model Alignment in `resolve-cli.mjs`

**Files:**
- Modify: `scripts/resolve-cli.mjs:41-83,135-157`
- Test: `test/resolution/resolve-cli.test.ts`

**Interfaces:**
- Consumes: `public.client_onboarding_details` row shape from `sql/001_create_client_onboarding_details.sql`
- Produces: `loadDataFromDb(applywizzId)` returning `{ rawCandidateData: { resumeParsed, clientOnboarding, clientProfile, clientAdditionalInfo }, candidateBankRows, locationMetadata, dbClient }`; default `aiModel = process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5'`

- [ ] **Step 1: Write the failing test**

```ts
it('uses claude-haiku-5-5 as default ANTHROPIC_MODEL fallback and accepts clientOnboarding row', async () => {
  const prevModel = process.env.ANTHROPIC_MODEL;
  delete process.env.ANTHROPIC_MODEL;
  const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
  // run main() with --offline and ANTHROPIC_API_KEY='test-key'
  // assert log output includes 'claude-haiku-5-5' and never 'claude-3-5-sonnet-20241022'
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/resolution/resolve-cli.test.ts`
Expected: FAIL because `resolve-cli.mjs` still logs `claude-3-5-sonnet-20241022`.

- [ ] **Step 3: Update `loadDataFromDb` and `aiModel` fallback in `scripts/resolve-cli.mjs`**

Replace the two queries (`client_profiles` + `clients_additional_info`) with `SELECT * FROM public.client_onboarding_details WHERE applywizz_id = $1 LIMIT 1`, pass it as `clientOnboarding` (and `clientProfile` alias for compatibility) in `rawCandidateData`, update the missing-candidate check (`!dbData.rawCandidateData.resumeParsed || !dbData.rawCandidateData.clientOnboarding`), and set `const aiModel = process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5';`.

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/resolution/resolve-cli.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/resolve-cli.mjs test/resolution/resolve-cli.test.ts
git commit -m "feat(resolution): query client_onboarding_details and default to claude-haiku-5-5"
```

---

### Task 2: 69-Column Candidate Aggregation in `client-aggregator.mjs`

**Files:**
- Modify: `src/resolution/client-aggregator.mjs:1-218`
- Test: `test/resolution/client-aggregator.test.ts`

**Interfaces:**
- Consumes: `{ resumeParsed, clientOnboarding?, clientProfile?, clientAdditionalInfo? }`
- Produces: Normalized `candidate` object with `identity` (incl. `middleName`), `applicationMailbox`, `residentialAddress` (incl. `county`, `provinceTerritory`), `compensation` (`salaryRange`, `salaryPeriod`), `availability` (`desiredStartDate`, `noticePeriod`), `workAuth` (incl. `workAuthDetails`, `needsSponsorship`, `canProvideLegalDocs`, `canPerformEssentialFunctions`), `legalDisclosures` (incl. `dischargedForPolicyViolation`, `failedOrRefusedDrugTest`, `usesSubstancesAffectingDuties`, `substancesDescription`), `companyHistory` (`workedForCompanyBefore`, `referredByAgency`), `relatives` (`hasRelativesInCompany`, `relativesDetails`), `licenses` (`financialLicenses`), `links` (`linkedinUrl`, `githubUrl`, `portfolioUrl`), `demographics` (incl. `pronouns`, `sexualOrientation`), `experienceYears`, `educationSummary` (`highestEducation`, `universityName`, `cumulativeGpa`, `mainSubject`, `graduationYear`, `educationPercentage`), and `employmentContext` (the 13 safe secondary status/preference fields).

- [ ] **Step 1: Write the failing test**

```ts
it('aggregates 69 onboarding columns from clientOnboarding while keeping resume_parsed authoritative and excluding sensitive PII', () => {
  const result = aggregateCandidate({
    resumeParsed: { first_name: 'Alex', last_name: 'Morgan', email: 'alex@example.com', phone: '5551234567', work_experience: [], education: [] },
    clientOnboarding: {
      applywizz_id: 'AWL-1',
      middle_name: 'J',
      county: 'Fairfax',
      salary_range: '$120,000 - $140,000',
      salary_period: 'Annual',
      notice_period: '2 weeks',
      desired_start_date: 'Immediately',
      willing_to_travel: true,
      worked_for_company_before: false,
      has_relatives_in_company: false,
      referred_by_agency: false,
      financial_licenses: 'Series 7',
      linkedin_url: 'https://linkedin.com/in/alex',
      experience: '6 years',
      employment_status: 'Employed',
      date_of_birth: '1990-01-01',
      religion: 'Private'
    }
  });
  expect(result.identity.middleName).toBe('J');
  expect(result.residentialAddress.county).toBe('Fairfax');
  expect(result.compensation.salaryRange).toBe('$120,000 - $140,000');
  expect(result.links.linkedinUrl).toBe('https://linkedin.com/in/alex');
  expect(result.employmentContext.employmentStatus).toBe('Employed');
  expect((result as any).dateOfBirth).toBeUndefined();
  expect((result as any).religion).toBeUndefined();
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/resolution/client-aggregator.test.ts`
Expected: FAIL (`missing_client_profile` or missing properties).

- [ ] **Step 3: Implement `aggregateCandidate` 69-column mapping in `src/resolution/client-aggregator.mjs`**

Accept `const profile = clientOnboarding || clientProfile;` (supporting both unified `client_onboarding_details` and legacy test fixtures), populate `county` directly when `profileCounty` wasn't parsed from `full_address`, and map all 56 active + 13 safe secondary columns into the structured groups above while omitting `date_of_birth`, `religion`, and operational columns.

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/resolution/client-aggregator.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/resolution/client-aggregator.mjs test/resolution/client-aggregator.test.ts
git commit -m "feat(resolution): map 69 client_onboarding_details columns in client-aggregator"
```

---

### Task 3: Canonical Normalizer, Disambiguation, Conditional Gating, Multi-Select & Datepicker Parts in `deterministic-mapper.mjs`

**Files:**
- Modify: `src/resolution/deterministic-mapper.mjs:1-362`
- Test: `test/resolution/deterministic-mapper.test.ts`

**Interfaces:**
- Produces:
  - `canonicalizeQuestion(label: string): string` (exported helper shared with `bank-matcher.mjs` — strips filler words `please`, `enter`, `select`, `provide`, `for this role`, `currently`, `your`, punctuation, and collapses whitespace)
  - `reconcileMultiChoice(targets: string[], options?: string[]): string[] | null`
  - `formatDateParts(dateStr: string | null, parts?: { part: string }[]): Record<string, string> | null`
  - Updated `mapDeterministicFacts(scanMap, candidate, location)` with:
    1. Disambiguated repeatable rules (`Employer City` -> `item.city`, `Employer Country` -> `'United States'`, never `item.employer`; `Links` repeatable -> `linkedinUrl`, `githubUrl`, `portfolioUrl`).
    2. Base-first resolution + conditional branch gating matching `field.key === branch.parentQuestionKey || field.label === branch.parentQuestionKey` against `branch.triggerOption`.
    3. New Tier 1 rules: `middle_name`, `willing_to_relocate`, `willing_to_travel`, `worked_for_company_before`, `has_relatives_in_company`, `desired_start_date` / `notice_period`, `pronouns`, `sexual_orientation`.
    4. `datepicker` `parts` (`2p` vs `3p`) and `select` with `multiple: true` (`string[]`).

- [ ] **Step 1: Write the failing tests**

```ts
it('maps Employer City to item.city rather than item.employer, and Employer Country to United States', () => { /* ... */ });
it('gates conditionalBranches so No-answered parents do not emit Yes-only child fields', () => { /* ... */ });
it('emits 2-part { month, year } for 2-part datepickers and 3-part for 3-part datepickers', () => { /* ... */ });
it('resolves Links repeatable and new Tier 1 rules (middleName, relocate, travel, noticePeriod, pronouns)', () => { /* ... */ });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/resolution/deterministic-mapper.test.ts`
Expected: FAIL on `Employer City` returning `item.employer`, un-gated `revealedFields`, and 3-part date emitted for 2-part `parts`.

- [ ] **Step 3: Implement canonical normalizer, disambiguated rules, branch gating, `parts`, and `multiple` in `src/resolution/deterministic-mapper.mjs`**

Order specific compound checks (`employer city`, `employer country`, `address line 2`) before bare nouns (`employer`, `address`), resolve `section.fields` before iterating `section.conditionalBranches`, and pass `subField.parts` / `field.parts` to `formatDateParts`.

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/resolution/deterministic-mapper.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/resolution/deterministic-mapper.mjs test/resolution/deterministic-mapper.test.ts
git commit -m "fix(resolution): disambiguate repeatable/base rules, gate conditional branches, and support date parts"
```

---

### Task 4: Grammar-Resilient & Type-Safe Question Bank Matching in `bank-matcher.mjs`

**Files:**
- Modify: `src/resolution/bank-matcher.mjs:1-128`
- Test: `test/resolution/bank-matcher.test.ts`

**Interfaces:**
- Consumes: `canonicalizeQuestion` from `./deterministic-mapper.mjs`
- Produces: `matchQuestionBank(unresolvedQuestions, candidateBankRows, options)` supporting `select` with `multiple: true` (`string[]`), canonicalized token similarity, `field_type` compatibility checks, and company-name mismatch rejection on employer-specific questions.

- [ ] **Step 1: Write the failing tests**

```ts
it('matches light grammar variations via canonicalizeQuestion while rejecting mismatched field types and multi-select invalid options', () => { /* ... */ });
it('rejects cross-employer bank matches when company names differ in employment-history questions', () => { /* ... */ });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/resolution/bank-matcher.test.ts`
Expected: FAIL on light grammar mismatch / cross-employer match / `multiple: true` select.

- [ ] **Step 3: Implement canonicalized matching, type guard, company-name guard, and `multiple: true` in `src/resolution/bank-matcher.mjs`**

Use `canonicalizeQuestion` inside `cleanText`, skip `bankRow` when `bankRow.field_type` is incompatible (e.g. `datepicker` vs `select`) or when both labels name a specific company (`by <Company>`) that differs, and handle `field.type === 'select' && field.multiple` via `reconcileMultiChoice`.

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/resolution/bank-matcher.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/resolution/bank-matcher.mjs test/resolution/bank-matcher.test.ts
git commit -m "feat(resolution): add canonical normalization and type/multi-select guards to bank-matcher"
```

---

### Task 5: Enriched 69-Column `candidateSummary` & Multi-Select Support in `ai-resolver.mjs`

**Files:**
- Modify: `src/resolution/ai-resolver.mjs:36-80,191-244`
- Test: `test/resolution/ai-resolver.test.ts`

**Interfaces:**
- Produces: `buildResolutionPrompt(questions, candidate)` including `compensation`, `availability`, `mobility`, `companyHistory`, `relatives`, `licenses`, `experienceYears`, `educationSummary`, and `employmentContext` (without `date_of_birth` or `religion`), and `resolveWithClaude()` supporting `select` with `multiple: true` (`string[]`) + `question.parts` metadata in `formattedQuestions`.

- [ ] **Step 1: Write the failing tests**

```ts
it('includes compensation, availability, licenses, and safe employmentContext in prompt while excluding dateOfBirth/religion', () => { /* ... */ });
it('validates and reconciles array answers for select fields with multiple: true', () => { /* ... */ });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/resolution/ai-resolver.test.ts`
Expected: FAIL (`salaryRange` missing from prompt; `multiple: true` array coerced to string).

- [ ] **Step 3: Update `buildResolutionPrompt` and `resolveWithClaude` in `src/resolution/ai-resolver.mjs`**

Add the enriched candidate groups to `candidateSummary`, pass `multiple: Boolean(q.multiple)` and `parts: q.parts || null` in `formattedQuestions`, and validate `Array.isArray(res.answer)` with `reconcileMultiChoice` when `question.type === 'select' && question.multiple`.

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm vitest run test/resolution/ai-resolver.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/resolution/ai-resolver.mjs test/resolution/ai-resolver.test.ts
git commit -m "feat(resolution): enrich Claude prompt with 69-column context and multi-select support"
```

---

### Task 6: Answer Store Validation & End-to-End Pipeline Verification

**Files:**
- Modify: `src/oracle/test-answer-store.mjs:80-90`
- Test: `test/test-answer-store.test.ts`, `test/resolution/resolve-pipeline.test.ts`

**Interfaces:**
- Produces: `createTestAnswerStore().save()` accepting `string[]` for `select` when `field.multiple === true` and accepting 2-part `{ month, year }` when `field.parts` only has `month`/`year`.

- [ ] **Step 1: Write the failing tests**

```ts
it('accepts string[] for multi-select and 2-part { month, year } for 2-part datepicker in test-answer-store', async () => { /* ... */ });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/test-answer-store.test.ts`
Expected: FAIL (`invalid_choice` for array on `select`, `invalid_answer_value` for 2-part date).

- [ ] **Step 3: Update `select` and `datepicker` validation in `src/oracle/test-answer-store.mjs`**

Allow `Array.isArray(value)` of valid `field.options` when `field.type === 'select' && field.multiple`, and validate `datepicker` keys against `field.parts?.map(p => p.part) || ['month', 'day', 'year']`.

- [ ] **Step 4: Run full verification**

Run: `corepack pnpm eslint . && corepack pnpm tsc --noEmit && corepack pnpm vitest run test/resolution/ test/test-answer-store.test.ts && node scripts/check-docs.mjs`
Expected: All resolution & answer-store tests pass, 0 lint/type/doc errors.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/test-answer-store.mjs test/test-answer-store.test.ts test/resolution/resolve-pipeline.test.ts
git commit -m "feat(resolution): support multi-select and 2-part datepicker in answer store and pipeline"
```
