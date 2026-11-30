Status: DRAFT

# Answer Resolution Pipeline and Client Flow Implementation Plan

> **For agentic workers:** Follow this plan task-by-task. Use checkbox (`- [ ]`) syntax for tracking. Run focused tests after each step and maintain context by reviewing `STATE.md` and `docs/INTERVIEW_LOG.md`.

**Goal:** Build the complete client data ingestion, 4-tier answer resolution pipeline, and filler bridge CLI (`scripts/resolve-cli.mjs`) that resolves required questions (with the Experience/Education cards exception), formats them into typed answer sets, and allows dry-run filling without manual data entry.

**Architecture:** 
- A unified candidate aggregator loads candidate data from `resume_parsed` (identity, contact, experience, education, skills — strictly excluding location) and `client_profiles` / `clients_additional_info` (location, work auth, legal disclosures, demographics).
- A location matcher formats raw addresses against `reference_metadata.oracle_us_locations` for Oracle comboboxes.
- A 4-tier resolution engine maps deterministic facts, queries verified candidate question bank entries, calls Claude AI with prompt caching for remaining required questions (confidence $> 0.80$ cutoff), and auto-saves accepted AI answers into `question_bank`.
- A pipeline bridge formats answers into typed `answers[]` compatible with `fill-controls.mjs` and saves to `test-answer-store.mjs`.

**Tech Stack:** Node.js ESM, PostgreSQL (`pg`), Playwright, Vitest.

**Spec & Tasks:** `tasks/005-answer-resolution-pipeline.md`, `docs/ANSWER_RESOLUTION.md`, `docs/DATA_MODEL.md`.

---

## Global Constraints

- **Strict Client Privacy:** Never commit real client data, real resume text, OTPs, or production credentials to the repository, tests, or logs. Use synthetic fixtures in tests.
- **Required-Only Scope:** Resolve required fields only ([ADR-025](docs/decisions/ADR-025-required-question-scope.md)).
- **Explicit Exception:** Education and Experience timeline cards must always be populated for as many cards as exist in the parsed resume, regardless of whether the form marks the container optional.
- **Untrusted Question Text:** Question prompts from external sites are treated as untrusted data in Claude prompts ([ADR-031](docs/decisions/ADR-031-structured-untrusted-question-input.md)).
- **No Direct Live DDL:** Any database schema migration remains owner-reviewed and manually applied ([ADR-047](docs/decisions/ADR-047-owner-applied-versioned-sql.md)).
- **Global Submission Lock:** Fill execution remains dry-run only; never click Submit.

---

### Task 1: Synthetic Fixtures & Candidate Aggregator

**Files:**
- Create: `test/resolution/fixtures/mock-candidate.mjs`
- Create: `src/resolution/client-aggregator.mjs`
- Create: `test/resolution/client-aggregator.test.ts`

**Details:**
- Build synthetic mock candidate data representing realistic `resume_parsed`, `client_profiles`, and `clients_additional_info` records.
- Implement `aggregateCandidate(clientData)`:
  - Extract `first_name`, `last_name`, `full_name`, `email`, `phone`, `work_experience[]`, `education[]`, `skills`, `certifications` from `resume_parsed`.
  - **Explicitly ignore location from `resume_parsed`.**
  - Extract `full_address`, `state_of_residence`, `zip_or_country`, `eligible_to_work_in_us`, `require_future_sponsorship`, `is_over_18`, `willing_to_relocate`, drug screening, background check, felonies, race/ethnicity, gender, veteran status, disability from `client_profiles`.
  - Extract `company_email` (application mailbox) and `visa_type` from `clients_additional_info`.

**Checklist:**
- [ ] Create synthetic candidate fixtures with distinct resume vs profile locations to prove location exclusion.
- [ ] Write failing unit test in `test/resolution/client-aggregator.test.ts` checking source precedence and location exclusion.
- [ ] Implement `src/resolution/client-aggregator.mjs`.
- [ ] Run vitest: `corepack pnpm exec vitest run test/resolution/client-aggregator.test.ts`.

---

### Task 2: Oracle Location Matcher

**Files:**
- Create: `src/resolution/location-matcher.mjs`
- Create: `test/resolution/location-matcher.test.ts`

**Details:**
- Connects candidate residential address to `reference_metadata.oracle_us_locations` (cities, states, counties, postalCodes).
- Normalizes raw address inputs (e.g. City: "Falls Church", State: "VA", Zip: "22046") into Oracle's indexed autocomplete entries (e.g. City combobox: `"Falls Church, Falls Church City, VA"`, State: `"VA"` or `"Virginia"`).
- Handles fallback graceful degradation when metadata lookup finds no exact match.

**Checklist:**
- [ ] Create unit tests with mock `oracle_us_locations` payload testing City, State, County, and Postal Code matching.
- [ ] Implement `matchOracleLocation(address, locationMetadata)`.
- [ ] Run vitest: `corepack pnpm exec vitest run test/resolution/location-matcher.test.ts`.

---

### Task 3: Deterministic Fact Mapper & Repeatables (Tier 1)

**Files:**
- Create: `src/resolution/deterministic-mapper.mjs`
- Create: `test/resolution/deterministic-mapper.test.ts`

**Details:**
- Iterates through scanned form map sections and fields.
- Skips optional fields, EXCEPT:
  - Evaluates `repeatableGroups` for Experience (`timeline-form`, `profile-item-form`) and Education.
  - Generates entries for **every card in the resume** with `entryKey: "exp-1"`, `"exp-2"`, etc.
- Maps Identity, Phone, Email, Location (via location matcher), Work Authorization, Legal disclosures, and Demographics.
- Reconciles profile values with field `options` (e.g. matching `client_profiles.veteran_status` to form option labels via token overlap).
- Returns `{ resolvedAnswers: [], unresolvedQuestions: [] }`.

**Checklist:**
- [ ] Write failing unit test against Version 2 form map fixtures (testing standard fields, choice reconciliation, and multi-card repeatables).
- [ ] Implement `mapDeterministicFacts(scanMap, candidate, locationMetadata)`.
- [ ] Run vitest: `corepack pnpm exec vitest run test/resolution/deterministic-mapper.test.ts`.

---

### Task 4: Question Bank Semantic Matcher (Tier 2)

**Files:**
- Create: `src/resolution/bank-matcher.mjs`
- Create: `test/resolution/bank-matcher.test.ts`

**Details:**
- For unresolved required questions, queries candidate-scoped `question_bank` rows (`applywizz_id = :id`).
- Normalizes question labels and computes string/token similarity.
- Enforces similarity threshold $\ge 0.88$.
- **Strict choice validation:** For choice fields (`radio`, `radio_pills`, `select`, `checkbox_group`), verifies that the stored answer exists in the field's `options`.
- Rejects any bank answer whose value does not match allowed choices, returning it to unresolved.

**Checklist:**
- [ ] Write failing unit test with mock question bank rows testing exact match, token overlap, and invalid choice rejection.
- [ ] Implement `matchQuestionBank(unresolvedQuestions, candidateBankRows)`.
- [ ] Run vitest: `corepack pnpm exec vitest run test/resolution/bank-matcher.test.ts`.

---

### Task 5: Claude AI Batch Resolver & Bank Auto-Save (Tier 3)

**Files:**
- Create: `src/resolution/ai-resolver.mjs`
- Create: `test/resolution/ai-resolver.test.ts`

**Details:**
- Batches remaining unresolved required questions for the candidate.
- Caches static system prompt instructions ([ADR-032](docs/decisions/ADR-032-static-prompt-cache-and-call-efficiency.md)).
- Isolates untrusted question text in structured data tags ([ADR-031](docs/decisions/ADR-031-structured-untrusted-question-input.md)).
- Enforces confidence gate: strictly $> 0.80$ AND valid option choice AND citation reference ([ADR-028](docs/decisions/ADR-028-ai-confidence-cutoff.md)).
- **Auto-Save:** Generates SQL/upsert payload to persist accepted answers into `question_bank` with `source='ai'` ([ADR-030](docs/decisions/ADR-030-ca-corrections-upsert-bank.md)).

**Checklist:**
- [ ] Write failing unit test with mocked Anthropic client testing prompt construction, $> 0.80$ threshold, option validation, and bank upsert generation.
- [ ] Implement `resolveWithClaude(unresolvedQuestions, candidateContext, clientOptions)`.
- [ ] Run vitest: `corepack pnpm exec vitest run test/resolution/ai-resolver.test.ts`.

---

### Task 6: Resolution Orchestrator & CLI Bridge

**Files:**
- Create: `src/resolution/resolve-pipeline.mjs`
- Create: `scripts/resolve-cli.mjs`
- Create: `test/resolution/resolve-pipeline.test.ts`

**Details:**
- `resolvePipeline({ scanMap, candidate, questionBankRows, locationMetadata, claudeClient })` runs Tiers 1 $\rightarrow$ 2 $\rightarrow$ 3, collecting resolved answers and unresolved fields.
- Validates all output answers against `test-answer-store.mjs` type contracts (`validQuestionKeys`).
- `scripts/resolve-cli.mjs`:
  - CLI arguments: `--client <applywizz_id> --url <job_url> [--db] [--headed]`.
  - Reads DB or local fixtures.
  - Saves the generated answer set into `test-answer-store` returning an immutable `answerSetId`.
  - Outputs a summary report (Tier 1 count, Tier 2 count, Tier 3 count, unresolved count).

**Checklist:**
- [ ] Write integration test verifying the full pipeline against a complete form map fixture.
- [ ] Verify output answer set loads cleanly in `test-answer-store.load()` and can be fed to `fill-phase.mjs`.
- [ ] Implement `scripts/resolve-cli.mjs`.
- [ ] Run vitest across all resolution tests.

---

### Task 7: Verification, Documentation, and State Handoff

**Details:**
- Run full suite: `corepack pnpm verify` (lint, typecheck, tests, secretlint, doc checks).
- Update `STATE.md` with Task 005 progress.
- Record safe dry-run evidence.
