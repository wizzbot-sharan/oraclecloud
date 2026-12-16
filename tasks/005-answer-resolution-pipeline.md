Status: DRAFT

# Task 005: Client data ingestion, resolution pipeline, and filler bridge

## Why and scope

- **Intended user-visible or operational result:** Given a target Oracle posting URL and an eligible client ID (`applywizz_id`), assemble the candidate's data, resolve scanned form questions into typed answers across a 4-tier pipeline, and output a validated answer set directly consumable by the dry-run filler without manual entry. Accepted Haiku and Sonnet answers automatically persist to the candidate's question bank.
- **In scope:**
  - Client data loader reading `resume_parsed`, `client_profiles`, and `clients_additional_info` under the owner's exact source rules (resume identity/skills/experience without location; profile address, legal disclosures, and demographics).
  - Oracle location matcher connecting candidate residential address to `reference_metadata.oracle_us_locations` (cities, states, counties, postalCodes) for exact combobox string formatting.
  - Form map resolver linking target posting URL to Version 2 scan map (`.diagnostics/scans/` and `form_templates`).
  - Deterministic fact mapper (Tier 1: Identity, Contact, Address, Education, Experience repeatables, Work Auth, Demographics).
  - Question bank semantic matcher (Tier 2: candidate-scoped lookup with choice reconciliation against form options).
  - Claude AI contextual resolver (Tier 3: Haiku, then Sonnet only for Haiku leftovers; prompt caching, untrusted question isolation, >0.70 confidence cutoff, and automated upsert to `question_bank` with `source='ai'`).
  - Pipeline bridge CLI (`scripts/resolve-cli.mjs`) that accepts `--client <id> --url <url>`, executes resolution, reports tier breakdown, and saves the answer set into the test answer store for `oracle-fill-cli.mjs`.
  - Focused synthetic unit tests with sanitized mock fixtures and zero live PII.
- **Out of scope:**
  - Automatic submission (global submission gate remains locked).
  - Bulk batch job scheduling across all 412 postings (runs on explicit target client-posting pairs).
  - Live production database schema migrations (any DDL remains owner-applied).
  - Real client records in test fixtures, Git commits, or logs.
- **Relevant ADRs/docs:**
  - [ADR-013](docs/decisions/ADR-013-upstream-client-sync.md), [ADR-014](docs/decisions/ADR-014-resume-parsed-precedence.md), [ADR-015](docs/decisions/ADR-015-canonical-oracle-job-key.md), [ADR-025](docs/decisions/ADR-025-required-question-scope.md) through [ADR-033](docs/decisions/ADR-033-manual-answer-quality-review.md), [ADR-061](docs/decisions/ADR-061-contextual-form-matching.md), [ADR-062](docs/decisions/ADR-062-local-manual-test-fill.md).
  - [ANSWER_RESOLUTION.md](docs/ANSWER_RESOLUTION.md), [DATA_MODEL.md](docs/DATA_MODEL.md), [INTERVIEW_LOG.md](docs/INTERVIEW_LOG.md).

## Choices for owner approval

- **Source rule confirmation:**
  - *Required-only boundary & exception:* Resolution is strictly restricted to required fields only ([ADR-025](docs/decisions/ADR-025-required-question-scope.md)), with one explicit exception: Education and Experience repeatable cards must always be filled for as many cards as mentioned in the candidate's resume, regardless of whether the form marks those containers optional.
  - *Identity & Contact:* First name, last name, full name, email, phone from `resume_parsed`.
  - *Location:* Explicitly excluded from `resume_parsed`. Read current address from `client_profiles` (`full_address`, `state_of_residence`, `zip_or_country`) and resolve autocomplete formatting via `reference_metadata.oracle_us_locations`.
  - *Application mailbox:* Use `clients_additional_info.company_email` for Oracle login/OTP credentials.
  - *Experience & Education:* Repeatable items constructed from `resume_parsed` `work_experience[]` and `education[]` using `entryKey` sequencing (e.g. `exp-1`, `exp-2`, `edu-1`).
  - *Legal & Demographics:* Work authorization, visa, background check, drug screening, felony disclosures, race/ethnicity, gender, veteran status, and disability from `client_profiles`.
- **Question bank auto-save:**
  - Claude answers (>0.70) with valid options and support are upserted to `question_bank` with `source='ai'`.
  - Human CA corrections update with `source='manual'` and `confidence=1.0`.
- **Exact files proposed:**
  - `src/resolution/client-aggregator.mjs` (unified candidate model builder)
  - `src/resolution/location-matcher.mjs` (address to Oracle metadata converter)
  - `src/resolution/deterministic-mapper.mjs` (Tier 1 deterministic mapper + repeatables)
  - `src/resolution/bank-matcher.mjs` (Tier 2 question bank similarity & option validator)
  - `src/resolution/ai-resolver.mjs` (Tier 3 Claude batch resolver + bank upsert)
  - `src/resolution/resolve-pipeline.mjs` (orchestrator uniting Tiers 1-4)
  - `scripts/resolve-cli.mjs` (CLI entry point outputting typed answer set)
  - `test/resolution/` (synthetic unit tests for all tiers and location matching)
  - Updates to `docs/INTERVIEW_LOG.md` and this task file.
- **Approval record (who, date, scope):** OPEN — Owner review requested 2026-11-24.

## Acceptance criteria

- [x] `client-aggregator` loads candidate data following the exact authority rules: identity/skills/experience from resume, location strictly excluded from resume, address/legal/demographics from profile.
- [x] `location-matcher` accurately maps raw profile addresses into Oracle combobox formats using `reference_metadata.oracle_us_locations` (cities, states, counties, postalCodes).
- [x] `deterministic-mapper` populates standard contact, work auth, EEO demographics, and repeatable work experience items with `entryKey` sequencing.
- [x] `bank-matcher` searches client-scoped `question_bank`, matches semantically ($\ge 0.88$), and rejects values that do not fit the field's `options`.
- [x] `ai-resolver` batches untrusted questions, enforces confidence $> 0.70$ with citation, and auto-saves accepted answers to `question_bank` with `source='ai'`.
- [x] `resolve-cli` runs end-to-end for a given client and URL, outputs an answer set that passes `test-answer-store.mjs` validation, and allows `oracle-fill-cli.mjs` to execute without manual data entry.
- [x] Zero real client PII in test fixtures, repository commits, or logs. All unit tests pass in `corepack pnpm verify`.

## Test plan

- **Automated checks:**
  - Unit tests for candidate aggregation with mock DB rows (verifying location exclusion from resume).
  - Location matching tests for city/state/county string normalization.
  - Option reconciliation tests for radio, radio_pills, select, and checkbox_group.
  - Claude mock tests verifying the 0.70 cutoff, untrusted question boundary, and bank upsert query.
  - End-to-end pipeline test producing a valid answer set verified against a Version 2 scan map fixture.
  - `corepack pnpm verify` passes lint, typecheck, tests, secret scan, and document checks.
- **Selected manual/live dry-run check:**
  - Run `node scripts/resolve-cli.mjs --client <applywizz_id> --url <oracle_url>` for a selected test client.
  - Inspect the generated answer set in the viewer.
  - Run `fill:dry-run --answer-set <id> --url <oracle_url> --headed` to verify automated form completion stopping at Submit.
- **Evidence to save without client data:**
  - Safe resolution report showing count of Tier 1, Tier 2, Tier 3 resolved fields, unresolved count, and execution time.

## Handoff

- **Status:** IMPLEMENTATION COMPLETE.
- **Changes and checks completed:** 
  - Modules implemented: `client-aggregator.mjs`, `location-matcher.mjs`, `deterministic-mapper.mjs`, `bank-matcher.mjs`, `ai-resolver.mjs`, `resolve-pipeline.mjs`, `resolve-cli.mjs`.
  - 22 synthetic unit tests pass across all resolution modules; lint, typecheck, secretlint, and doc checks pass cleanly.
- **Blockers and next action:** Ready for owner dry-run fill using generated answer sets.
- **Blockers and next action:** Await owner approval of Task 005 change set before implementing resolution modules.

## Handoff — Resolver Upgrade Notes (2026-11-28 / 2026-11-30)

### Completed so far
- **Scanner (`src/oracle/scan-phase.mjs`, `src/oracle/form-match.mjs`):** Updated and verified (`16/16` in `test/oracle-scan-phase.test.ts`). Live scans on `job_413` (`eofe-82022`, multi-page) and `job_12` (`emit-99099`, single-page) now capture `options[]` for all non-address comboboxes, `multiple: true` on `cx-multi-select-input` (`s2:f15`), and `datepicker` `parts` (`month`/`year` vs `month`/`day`/`year`) without duplicate standalone `select`s.
- **Unified onboarding table (`sql/001_create_client_onboarding_details.sql`, `src/clients/client-sync.mjs`, `scripts/sync-clients.mjs`):** Created `public.client_onboarding_details` and populated **138 rows** via `corepack pnpm sync:clients`.

### Completed (2026-11-30)
- **Resolver Upgrade implemented (`docs/superpowers/plans/2026-11-30-resolver-upgrade.md`):**
  1. `scripts/resolve-cli.mjs`: Switched to `public.client_onboarding_details`, aligned `ANTHROPIC_MODEL` fallback to `claude-haiku-5-5`, added `--offline` synthetic PDF stub, and added graceful fallback when an S3 presigned `resume_url` returns `403`.
  2. `src/resolution/client-aggregator.mjs`: Mapped **69 columns** (`56` active + `13` safe secondary context fields), kept `resume_parsed` authoritative, and treated `end_date: 'Present'` as `isCurrent: true`.
  3. `src/resolution/deterministic-mapper.mjs`: Added `canonicalizeQuestion()`, `reconcileMultiChoice()`, `formatDateParts()` (ISO + `Mon YYYY` + `MM/YYYY` + 2p/3p `parts`), disambiguated repeatable rules (`Employer City` vs `Employer Name`, `Links`), parent-gated `conditionalBranches` (`key` or `label`), degree-level & decline synonyms, and optional `Upload Resume`.
  4. `src/resolution/bank-matcher.mjs` & `src/resolution/ai-resolver.mjs`: Added canonicalized similarity, `field_type` & cross-employer guards, enriched 69-column `candidateSummary`, and `multi_select` validation/upserts.
  5. `src/oracle/test-answer-store.mjs`: Added `select` `multiple: true` (`string[]`) and dynamic `datepicker` `parts` validation.
- **Verification:** `eslint .`, `tsc --noEmit`, `secretlint`, `check-docs`, `check-tracked`, and `38/38` unit tests (`test/resolution/` + `test/test-answer-store.test.ts`) passed. Live run on `AWL-45416` / `job_413` resolved **61 answers (`46` Tier 1, `15` Tier 2, `0` unresolved)** into Answer Set `5b1c3c67-7ee8-4866-a970-7ab8eb750430`.

### Completed (2026-12-01/02)
- **Address postal parsing & Education date rules (`docs/superpowers/plans/2026-12-02-education-dates-and-required-repeatables.md`):**
  1. `src/resolution/client-aggregator.mjs`: Updated `full_address` postal-code extraction to scan from the end for 5- or 6-digit codes so leading street numbers are skipped.
  2. `src/resolution/deterministic-mapper.mjs`: Added August (`08`) default month for year-only Education end dates, `deriveEducationStartDate()` (`endYear - 2` for Master's, `endYear - 4` for Bachelor's, month `08`), and surfaced all missing required Experience/Education repeatable sub-fields in `unresolvedQuestions`.
- **Verification:** `corepack pnpm verify` passed (`21/21` test files, `195/195` tests). Live `resolve` + `fill:dry-run --headed` on `job_415` (`fa-evmr-saasfaprod1|42147`) completed cleanly with `submit_visible` (`59` filled, `48` prefilled, `17` skipped, `1` unmapped live, `error: null`).

### Completed (2026-12-02 — Multi-client batch resolution & DB-backed viewer)
- **Plan:** [2026-12-02-multi-client-batch-resolution.md](../docs/superpowers/plans/2026-12-02-multi-client-batch-resolution.md).
- **Changes completed:**
  1. `sql/003_create_resolved_answers.sql`: Added `public.resolved_answers` (unique `(job_key, applywizz_id)`, `answers`, `unresolved_questions`, `tier_summary`, `status`, owner-applied per ADR-047).
  2. `src/resolution/resolved-answers-store.mjs` + `test/resolution/resolved-answers-store.test.ts`: Implemented DB upserts, `listResolvedAnswers`, `getResolvedAnswerSet` (with stale `scan_digest` detection), and `updateResolvedAnswerSetInPlace` (updates the same row, flips `status` to `'ready'` when no unresolved questions remain, and upserts changed non-repeatable fields into `public.question_bank` with `source='manual'`, `confidence=1.0`).
  3. `src/resolution/batch-resolver.mjs` + `test/resolution/batch-resolver.test.ts`: Implemented client-grouped cross-URL resolution (`getLinkedPairsForResolution`, `deduplicateTier3Questions`, `resolveClientBatch` with `35`-question Tier 3 chunking, and `resolveLinkedBatch`).
  4. `scripts/resolve-cli.mjs` & `scripts/oracle-scan-cli.mjs`: Added `--job-key`, `--range`, `--client`, `--all-pending`, `--force`, `--dry-run` on `resolve`, plus `--resolve` chaining on `scan`.
  5. `scripts/serve-viewer.mjs` & `tools/form-viewer/index.html` + `test/viewer.test.ts`: Added DB-first `/api/scans` and `/api/resolved-answers` (`GET`/`PUT`) endpoints, Resolved Answer Sets selector, `[UNRESOLVED]` highlighting, and in-place Save.
- **Required-only Experience/Education sub-fields & client-sync throttling (2026-12-02):** Updated `src/resolution/deterministic-mapper.mjs` to skip optional (`required !== true`) sub-fields inside Experience and Education cards (`53/53` resolution tests passing), and updated `src/clients/client-sync.mjs` + `scripts/sync-clients.mjs` to process `5` clients per batch with a `1000ms` pause (`4/4` tests passing).

### Next action
Run `corepack pnpm resolve --range ...` to populate `resolved_answers` with the streamlined required-only Experience/Education mapping. The Sonnet fallback was added on 2026-12-06 as described below.

### Haiku-to-Sonnet fallback — 2026-12-06

- **Owner approval:** Approved the named fallback change set in chat: Sonnet only for Haiku leftovers, no guessing from missing facts, strict `> 0.70` score, accepted answers saved to the same client bank, and no separate Sonnet review step. The owner supplies `ANTHROPIC_SONNET_MODEL` locally. The existing Apply gate remains.
- **Implementation:** Both batch and single-form resolution paths now run the fallback when configured. The candidate question payload includes available options and repeatable context. AI writes do not replace matching manual bank rows. Invalid or missing choices and malformed checkbox answers remain unresolved.
- **Checks:** Focused resolver tests passed; ESLint, TypeScript, secret scan, document checks, and tracked-file checks passed. Full `pnpm verify` reached 274/275 passing tests outside the sandbox; one unrelated viewer navigation test timed out at 2 seconds. No live Oracle or Anthropic call was made.
- **Next action:** Owner sets `ANTHROPIC_SONNET_MODEL=claude-sonnet-5-5` in the local environment and reviews the diff; then run a controlled dry resolution against an eligible pair and inspect the dashboard answer set before Apply.

### Safe model diagnostics — 2026-12-06

- **Owner approval:** After comparing the two recent Resolve runs, the owner approved safe per-model outcome counts and API/parse error codes to explain why Sonnet accepted zero answers. See the [diagnostics plan](../docs/superpowers/plans/2026-12-06-llm-resolution-diagnostics.md).
- **Implementation:** Each attempted Haiku/Sonnet batch records request status, measured duration, returned/accepted/unresolved counts, and validation rejection counts in `pipeline_events`. HTTP failure events include status and an allowlisted Anthropic error type. No raw model text, evidence, answers, or candidate content enters the activity event.
- **Checks:** Synthetic resolver and batch-event tests cover abstention, invalid output, HTTP failure, and content exclusion. Typecheck and focused lint pass. No live client resolution or database migration was run.
- **Next action:** After owner review, rerun one `--job-key` batch scope with `--force` and compare the new model events; it includes every linked client for that job and invalidates prior answer reviews for those pairs.

### Required repeatable parent gate — implemented & verified (2026-12-06 / 2026-12-16)

- **Plan:** [required repeatable parent gate](../docs/superpowers/plans/2026-12-06-required-repeatable-parent-gate.md). Required License/Certificate, Skill, Language, and other nonexception repeatables enter resolution only when `parentRequired === true` on the scanned `RepeatableGroup`, and only for `subField.required === true`. Experience, Education, and Links retain their existing exception.
- **Implementation:** `src/oracle/scan-phase.mjs` captures `parentRequired: true | false | null` on repeatable groups (including inline Links); `src/oracle/form-match.mjs` flags changed `parentRequired` as a structural mismatch; `src/resolution/deterministic-mapper.mjs` gates non-exception repeatables on `parentRequired === true` and maps explicit `certifications`, `skills`, and `languages` (surfacing required empty groups for review without fabricating entries); `src/resolution/ai-resolver.mjs` passes structured `certifications`, `options`, and `entryContext` and preserves `entryKey`/`entryContext` on resolved answers.
- **Checks:** Synthetic unit and pipeline tests added in `test/oracle-scan-phase.test.ts`, `test/form-match.test.ts`, `test/resolution/deterministic-mapper.test.ts`, `test/resolution/ai-resolver.test.ts`, and `test/resolution/resolve-pipeline.test.ts`. No live Oracle rescan or fill was run in this step.
- **Next action:** Owner reviews PR and runs live verification on job 44869 when ready.

### Combined resolver rulebook, conditional re-check, and repeatable parent gate — approved 2026-12-07

- **Plan:** [2026-12-07-resolver-rulebook-and-parent-gate.md](../docs/superpowers/plans/2026-12-07-resolver-rulebook-and-parent-gate.md).
- **Implementation:**
  - `src/oracle/scan-phase.mjs` + `src/oracle/form-match.mjs`: Added `parentRequired` (`true | false | null`) capture on `RepeatableGroup` and structural mismatch comparison.
  - `src/resolution/client-aggregator.mjs` + `src/resolution/field-rules.mjs`: Added `identity.initials`, `computedExperienceYears`, and declarative Tier 1 rules for `Total Experience In Years`, initials attestations, e-signature/certification textboxes, generic consent/drug/background choices, and `Military Spouse/Domestic Partner` defaults (onboarding always wins).
  - `src/resolution/deterministic-mapper.mjs` + `src/resolution/ai-resolver.mjs`: Gated non-exception repeatables on `parentRequired === true`, added `certifications` to AI `candidateSummary`, omitted `County *` from `unresolvedQuestions` when `Postal Code` or `City`+`State` resolved, and exported `resolveTriggeredConditionalBranches`.
  - `src/resolution/resolve-pipeline.mjs` + `src/resolution/batch-resolver.mjs`: Re-evaluated `conditionalBranches` after Tier 2 and Tier 3 answers.
  - **SSN drop, Sonnet schema/thinking, resumeExcerpt & rulebook polish (2026-12-07):** Added `hasSsnRequirement` + `dropJobKeyForSsn` in `src/jobs/job-sync.mjs`, `scripts/oracle-scan-cli.mjs`, and `src/resolution/batch-resolver.mjs`; disabled `thinking` and inlined the JSON schema in `SONNET_FALLBACK_PROMPT`; added PII-redacted `resumeExcerpt` + absent technical-skill `"No"` rule; split SSN consent vs digit exclusion; added `"How did you hear..."` non-referral channel defaults, employee-referral `"No"`, and current-Experience `End Date` skip.
