Status: DRAFT

# Interview log

## Dashboard workspace and activity — 2026-12-04

- **Decision:** The local dashboard groups linked clients and jobs, shows the scanned form and resolved/unresolved coverage, and offers Save Answers and per-pair Apply. Apply stops at Submit under `DRY_FILL=true`; under `DRY_FILL=false`, confirmation invokes the existing one-pair submission flow. This replaces the earlier separate Submit button wording. Railway is deferred.
- **Logging:** Record safe milestones, failures, and error codes for batch Scan, Resolve, and Fill from terminal and dashboard in a shared date-filtered history. No raw answers, OTP, client records, or captures enter the activity log.
- **Record:** [Task 008](../tasks/008-dashboard-activity.md); owner reviews/applies SQL 007 manually.

## Owner-approved submission gate — 2026-12-03

- **Decision:** `DRY_FILL=true` is the default and preserves capture-through-submit-visible without clicking. `DRY_FILL=false` enables only an explicit one-pair Submit action after current answer review. Capture before submit, wait 5 seconds, click once, wait 10 seconds, capture after submit, then close; headed and headless use the same flow.
- **Outcome record:** Persist before click; record the click as `submitted`; classify explicit Oracle confirmation as success, clear rejection as failed, and ambiguous results as unknown. Store safe URL host/path, reason, and private capture references; no automatic retry after any attempt.
- **Implementation boundary:** Local synthetic tests only; owner applies reviewed SQL manually. No live Oracle submission or Railway change is authorized by this implementation step.
- **Record:** [Task 007](../tasks/007-submission-gate-and-outcome-log.md), [ADR-065](decisions/ADR-065-env-gated-single-pair-submission.md).

## Plan amendments — 2026-11-19

- **Change:** Stage 8 adds an enforcement-design gate before hook/CI configuration. Inventory hard rules from `AGENTS.md` and security docs; assign tiers 1 database/infrastructure, 2 Git hook/CI, 3 agent-tool hook/permission, 4 automated test/eval, 5 prose only. For each rule, record mechanism, tool, proof test, and who configures it in `docs/ENFORCEMENT.md`.
- **Verification:** Check current official docs for each agent tool's hooks and permissions; mark unavailable facts `VERIFY` and name tools without equivalents. Demonstrate every hook/check using safe negative tests. Make hooks install on a fresh clone. Give exact manual configuration steps. Explicitly cover truthfulness with tests/evals where hooks cannot enforce it.
- **Stage 10:** Rerun every enforcement test and report remaining prose-only rules.
- **Ongoing:** Add rule-implying Stage 1–7 decisions to `docs/ENFORCEMENT.md` as candidate rules with possible mechanisms.
- **Handoff:** `STATE.md` was created now, under 60 lines; update at every stage end and on `save state`. Stage 6 refines it. Its first line is the requested new-chat instruction, followed by `Status: DRAFT` on line 2.
- **Record:** [ADR-024](decisions/ADR-024-enforcement-design-and-state-handoff.md). Stage 2 remains confirmed; next stage is still gated on `next`.
- **Later Stage 3 decision:** The owner chose manual dashboard review instead of a golden answer eval in this phase. Stage 8 must flag answer truthfulness as manual/prose unless the owner changes that decision; other enforceable source and workflow checks remain in scope.

## Plan amendment 3 — 2026-11-20

- **Status:** Owner requested and confirmed the compressed plan; this amendment is recorded immediately. See [ADR-053](decisions/ADR-053-compress-foundation-stages-for-walking-skeleton.md).
- **Stage 6:** Short interview on proactivity, coding sign-off, and session start/end only. Write `AGENTS.md` under 120 lines, `CLAUDE.md` pointer, refine `STATE.md`, `tasks/_TEMPLATE.md`, and PR template after Stage 6 summary confirmation.
- **Stage 7:** Write only three skills, each under 80 lines: `session-handoff`, `plan-before-code`, `project-rules`. Other skills are deferred in `docs/BACKLOG.md` with trigger “write it when the agent repeats a mistake.”
- **Stage 8:** Before hook/CI config, keep the ADR-024 enforcement design: table of hard rules, mechanism/tier, tool, proof test, and config owner, using current official tool docs or `VERIFY`. Build minimal repo skeleton, `pnpm verify` (lint, typecheck, tests, secret scan), auto-installed pre-commit hook, CI, `.env.example`, at most four proposed MCPs, and owner-only manual checklist. Demonstrate every hook/check with a safe negative test.
- **Stage 9:** `docs/AGENT_ROLES.md` with builder and reviewer prompts only.
- **Stage 10:** Light contradiction check and top five gaps; supersedes the earlier full enforcement-test rerun. Stage 8 still proves each check when built.
- **After Stage 10:** With the required between-stage handoff, write small `docs/tasks/` items for a synthetic one-client/one-job/one-form walking skeleton and minimal review queue, each with acceptance criteria and a test plan. Update `STATE.md` and stop for owner review before any application code.
- **Gates:** Keep stage order; confirm each stage summary before its files and ask before moving to the next stage. All new files stay DRAFT. Time-box target is a couple of working sessions; report if the work exceeds that.

## Stage 1 — Product and scope

- **Status:** Confirmed by user; draft files written for review. Not approved.
- **Date:** 2026-11-18 (Asia/Kolkata).
- **Files written:** `docs/PRD.md`, `docs/ASSUMPTIONS.md`, `docs/BACKLOG.md`, `docs/INTERVIEW_LOG.md`, `docs/decisions/ADR-001` through `ADR-012`.
- **Open items:** Daily volume; existing table schemas; scanner side effects; form-map refresh; answer provenance and confidence; Zoho OTP isolation; artifact handling; submission proof and external duplicates; platform terms and stealth decision. See `docs/ASSUMPTIONS.md`.
- **Next gate:** Wait for the user to say `next` before Stage 2.

## Stage 2 — Architecture and data

- **Status:** Confirmed by user; draft files written for review. Not approved.
- **Date:** 2026-11-19 (Asia/Kolkata).
- **Files written:** `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md`, updates to `docs/ASSUMPTIONS.md` and this log, `docs/decisions/ADR-013` through `ADR-023`.
- **Open items:** Exact `jobs`, CA mapping, and question-bank DDL; daily throughput; scan refresh; scanner side effects; artifact controls; submission evidence; Stage 3 answer policy and Stage 4 security controls. See `docs/ASSUMPTIONS.md` and `docs/SECURITY_ISSUES.md`.
- **Next gate:** Wait for the user to say `next` before Stage 3.

## Stage 3 — Answer resolution

- **Status:** Confirmed by user; draft files written for review. Not approved.
- **Date:** 2026-11-19 (Asia/Kolkata).
- **Files written:** `docs/ANSWER_RESOLUTION.md`, `docs/decisions/ADR-025` through `ADR-033`; updates to `docs/DATA_MODEL.md`, `docs/ASSUMPTIONS.md`, `docs/ENFORCEMENT.md`, `STATE.md`, and this log.
- **Open items:** Claude call/spending limits; approval-state schema; quality criteria for future automatic runs; Stage 4 privacy controls for prompt data and question-bank access. See `docs/ASSUMPTIONS.md` and `docs/SECURITY_ISSUES.md`.
- **Next gate:** Wait for the user to say `next` before Stage 4.

## Stage 4 — Security and compliance

- **Status:** Confirmed by user (`okay`); draft files written for review. Not approved.
- **Date:** 2026-11-19 (Asia/Kolkata).
- **Files written:** `docs/SECURITY.md`, `docs/COMPLIANCE.md`, `docs/decisions/ADR-034` through `ADR-042`; updates to `docs/SECURITY_ISSUES.md`, `docs/ENFORCEMENT.md`, `docs/ASSUMPTIONS.md`, `docs/ARCHITECTURE.md`, `docs/PRD.md`, `STATE.md`, and this log.
- **Confirmed:** Basic dashboard login; synchronized CA email/role and client mapping; one shared CA password and developer account; no application session expiry; manual account/artifact removal; fresh Oracle OTP flow; no OTP or sensitive logs; capture every fill page locally on laptop or in private production Supabase Storage; headless browser changes and human-paced visible actions; pause at challenges. See the ADRs and security docs for consequences.
- **Open/VERIFY:** Jurisdictions, consent evidence, employer terms, Zoho API scope, live DB grants/RLS, Supabase bucket policies, deletion completeness, Auth token behavior, local project/schema, video/trace policy, encryption configuration, and a production security review. The shared password prevents reliable human CA attribution. See `docs/ASSUMPTIONS.md` and `docs/SECURITY_ISSUES.md`.
- **Next gate:** Wait for the user to say `next` before Stage 5. No application implementation or live database change is authorized by this planning record.

## Stage 5 — Engineering workflow

- **Status:** Confirmed by user; draft files written for review. Not approved.
- **Date:** 2026-11-20 (Asia/Kolkata).
- **Files written:** `docs/WORKFLOW.md`, `docs/TESTING.md`, `docs/ENVIRONMENTS.md`, `docs/DEPLOYMENT.md`, `docs/RUNBOOK.md`, `docs/ROADMAP.md`, `docs/decisions/ADR-043` through `ADR-052`; updates to `docs/PRD.md`, `docs/ANSWER_RESOLUTION.md`, `docs/ARCHITECTURE.md`, `docs/DATA_MODEL.md`, `docs/ASSUMPTIONS.md`, `docs/ENFORCEMENT.md`, ADR-010, ADR-029, `STATE.md`, and this log.
- **Confirmed:** Short branches/PRs and owner merge approval; one owner-maintained Supabase database; restricted test schema; selected real-data local dry runs; versioned SQL manually applied by owner; focused tests and live Oracle review; developer-only initial dashboard; manual developer sync/scan/resolve triggers; later CA/developer Apply immediately approves and queues fill; global submit gate separate; safe per-application pause and developer-only retry; same Git-linked code on Railway with private capture bucket; no deployment-triggered processing; rollback via pause and prior app version if needed.
- **Open items:** Current workspace has no Git repository; exact database and `jobs`/mapping schema, test-role isolation, backup/restore and SQL application record, Railway configuration, trigger controls, progress timeout, alert thresholds, and live submission proof remain for implementation or Stage 8. One database has no staging safety net.
- **Next gate:** Wait for the user to say `next` before Stage 6. Stage 6 refines existing `STATE.md` and creates agent rules; no application code in this foundation phase.

## Stage 6 — Agent rules and memory (compressed)

- **Status:** Confirmed by user; draft files written for review. Not approved.
- **Date:** 2026-11-20 (Asia/Kolkata).
- **Files written:** `AGENTS.md` (replacing a minimal pre-existing version), `CLAUDE.md`, `tasks/_TEMPLATE.md`, `.github/PULL_REQUEST_TEMPLATE.md`, `docs/decisions/ADR-054`; updates to `STATE.md`, `docs/ENFORCEMENT.md`, and this log.
- **Confirmed:** Read-only inspection may proceed. Before edits or a new project decision, an agent shows choices, recommends one, names the exact change set/checks, and waits for owner approval; new scope needs new approval. Session start reads `AGENTS.md`, `STATE.md`, interview log, and relevant docs. Session end reports changes, checks, blockers, next action, and approved handoff updates. Stage and foundation implementation gates persist.
- **Open items:** Tool-specific enforcement of approval is Stage 8 work; no agent hook can fully prove that the owner reviewed every decision. The existing Git repository is still absent.
- **Next gate:** Wait for the user to say `next` before Stage 7. Stage 7 creates only the three approved minimum skills, each under 80 lines, after its stage-specific review.
- **Owner correction, 2026-11-20:** Owner requested the four Think Before Coding / Simplicity First / Surgical Changes / Goal-Driven Execution principles in `AGENTS.md` and removal of `CLAUDE.md`. Both changes were made. Stage 7 may start now. Owner clarified that only Claude Code is not used; the runtime Claude API resolver remains in scope.

## Stage 7 — Three skills (compressed)

- **Status:** Complete with two skills after owner deferral of the third. All files remain DRAFT, not approved.
- **Date:** 2026-11-20 (Asia/Kolkata).
- **Skill 1:** `skills/session-handoff/SKILL.md` written after the owner confirmed its rules and approved its change set; `docs/decisions/ADR-055` records the decision. `AGENTS.md` points to the skill; `STATE.md` and this log updated.
- **Format exception:** Owner approved YAML frontmatter as the first line of each `SKILL.md`, with `Status: DRAFT` as its first frontmatter field, so Codex can discover the skill.
- **Skill 2:** `skills/plan-before-code/SKILL.md` written after four project-specific rules and owner approval; `docs/decisions/ADR-056` records the decision. `AGENTS.md` points to it; `STATE.md` and this log updated.
- **Owner change:** Owner deferred `project-rules` and explicitly moved to Stage 8. It is in `docs/BACKLOG.md` under the repeated-mistake trigger; see `docs/decisions/ADR-057`. Stage 7 is complete with two DRAFT skills.

## Stage 8 — Tools and enforcement (compressed)

- **Status:** Confirmed by owner; DRAFT tooling files written and local negative proofs passed. Await `next` before Stage 9. No MCP connection or live service change has been made.
- **Date:** 2026-11-20 (Asia/Kolkata).
- **Decisions:** Owner will initialize Git. Use pinned pnpm via Corepack, TypeScript, ESLint, Vitest, Husky, and Secretlint; CI uses synthetic data and no live secrets. Prove each check built now with safe negative cases in a disposable Git repo if project Git is not yet initialized. Runtime rules remain PLANNED until application code exists.
- **MCP scope:** Playwright MCP gets an isolated browser for Oracle inspection under the no-submit rule. Railway MCP is for project/service debugging; mutations need owner approval. Supabase MCP is project-scoped and read-only, with owner confirmation before every action. Do not enable the Supabase connection until a harmless call proves that Codex prompts per action. Owner credentials and project linking are manual; no tokens belong in repo.
- **Files written:** `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.json`, `eslint.config.mjs`, `.secretlintrc.yml`, `.gitignore`, `.env.example`, `.husky/pre-commit`, `.github/workflows/verify.yml`, `scripts/` checks and proof harness, `test/enforcement.test.ts`, `docs/TOOLING.md`, `docs/decisions/ADR-058`, and updates to `docs/ENFORCEMENT.md`, `STATE.md`, and this log.
- **Proof:** `corepack pnpm verify` passed with 9 tests; `corepack pnpm prove:enforcement` passed 10 deliberate failures, including fake-secret and `.env` commits in disposable Git; frozen lockfile install passed. The generated pnpm lockfile must retain parser format and cannot start with a DRAFT comment.
- **Open items:** GitHub CI/branch protection await owner Git initialization and push. Agent pre-edit/destructive-command hooks and per-action MCP confirmations remain VERIFY; no such control is claimed active. Runtime/database security controls remain PLANNED. See `docs/TOOLING.md` owner checklist.
- **Next gate:** Wait for owner `next` before Stage 9. No application code has been written.

## Stage 9 — Builder and reviewer chats (compressed)

- **Status:** Owner confirmed the smaller Stage 9 change set and parallel-work clarification; DRAFT files written for review. Await `next` before Stage 10.
- **Date:** 2026-11-20 (Asia/Kolkata).
- **Decision:** Fresh builder chat per approved task and fresh independent reviewer chat per PR. Two or three tasks may run concurrently only after Git setup, in separate worktrees/branches with independent scope. One builder owns overlapping files/migrations; one integrator updates `STATE.md` after reviewed merges. Until Git exists, edit tasks sequentially. See [ADR-059](decisions/ADR-059-parallel-chats-and-review-ownership.md).
- **Files written:** `docs/AGENT_ROLES.md`, `docs/decisions/ADR-059`; clarified `skills/session-handoff/SKILL.md`; updated `STATE.md` and this log. No application code or live service change.
- **Open items:** Git worktrees and a real PR review cannot be exercised until the owner initializes Git. Role prompts remain DRAFT; owner reviews before use.
- **Next gate:** Wait for owner `next` before the light Stage 10 audit. After its gate, draft synthetic walking-skeleton tasks and stop for review.

## Stage 10 — Light consistency audit

- **Status:** Owner confirmed the stale-statement corrections; DRAFT audit and corrections written for review. Stages 1–10 planning files are complete, not APPROVED.
- **Date:** 2026-11-20 (Asia/Kolkata).
- **Files written:** `docs/FOUNDATION_AUDIT.md`; targeted corrections to `AGENTS.md`, `docs/PRD.md`, `docs/ROADMAP.md`, `docs/WORKFLOW.md`, `docs/TESTING.md`, `docs/DEPLOYMENT.md`, `docs/SECURITY.md`, and `docs/ENFORCEMENT.md`; updates to `STATE.md` and this log.
- **Result:** Core decisions align. Synthetic task planning precedes the later real-client dry run. Local check configuration is distinguished from hosted CI; Playwright MCP isolation remains VERIFY. The audit lists five priority gaps and prose-only controls. No application code or live service change.
- **Open items:** See `docs/FOUNDATION_AUDIT.md` and `docs/SECURITY_ISSUES.md`. Git/GitHub, live database access policies, service connections, Oracle/Zoho behavior, and production compliance remain unverified.
- **Next gate:** Wait for owner `next` before drafting small `docs/tasks/` items for the synthetic one-client/one-job/one-form walking skeleton and minimal review queue. Stop for owner review before any implementation.

## Handoff after Stage 10 — 2026-11-20

- **Owner correction:** Inspect the actual Oracle application flow before drafting synthetic walking-skeleton tasks. A public-page web fetch failed; a Playwright inspection call was cancelled before any verified observation. No email, OTP, client data, or submission action was entered.
- **Next action:** In a fresh chat, read `AGENTS.md`, `STATE.md`, this log, and the foundation audit; inspect one provided public Oracle posting and its Apply landing in an isolated Playwright context, stopping before email entry. Report observed pages and unknowns. Plan a separate approved test-identity/Zoho OTP inspection before updating the design or task files.
- **Approval request:** Owner asked to mark all foundation material APPROVED and begin iterative work. Clarify whether approval applies to the planning baseline or every individual file header; `docs/SECURITY_ISSUES.md`, `docs/ENFORCEMENT.md`, and compliance items still contain OPEN/VERIFY findings. Do not equate planning approval with production readiness.

## Oracle login walkthrough and decision — 2026-11-20

- **Observation:** Two supplied public Oracle postings opened and reached email authentication. Both showed OTP after Next while the URL stayed at `/apply/email`; both reached `/apply/section/1` after OTP, with a visible first application form marked step 1 of 4. Neither showed a last-name prompt. No form fields were filled, no later section was opened, and no application was submitted. The temporary isolated browser was closed and generated workspace artifacts were removed.
- **External effects:** The designated mailbox received two verification emails. The required site terms checkboxes were accepted. Candidate-profile or draft creation on Oracle remains unverified.
- **Security finding:** Unauthenticated inbox and message reads succeeded for that mailbox. No all-users request was made. See [SEC-019](SECURITY_ISSUES.md).
- **Owner decision:** Use one Oracle `login_phase` for scan and fill. Skip hidden/honeypot fields; detect the visible page state as well as URL; handle a direct first section, OTP, and the known last-name branch. End login only at `/apply/section/1` with the form visibly loaded. On failure, capture a masked screenshot when safe, pause the affected attempt, and continue other work. Initial timing is 80–120 ms per email character, 400–800 ms between visible actions, 10 seconds per control and page transition, and mailbox polling every 10 seconds for up to 3 minutes. No automatic OTP resend. See [ADR-060](decisions/ADR-060-oracle-login-phase-state-and-pacing.md).
- **Approved docs-only scope:** ADR-060, architecture, testing, security issue register, interview log, and `STATE.md`; run `corepack pnpm verify`. Application code and live service changes remain outside this approval.

## Login task draft — 2026-11-20

- **Owner direction:** Create a reusable login function and a runner for multiple Oracle postings. Use the existing Zoho inbox and message API; the owner cannot change that API. Run sequentially with the dedicated test mailbox, stop at the first application section, and report per-posting outcomes. SEC-019 remains OPEN.
- **Polling design:** Snapshot recent inbox IDs just before Next. If OTP appears, poll that inbox every 10 seconds for up to 3 minutes; fetch only one new, unambiguous candidate message; extract one six-digit code in memory and verify. A stale, unrelated, or ambiguous message pauses the attempt. Do not use the all-users endpoint or log the code/body.
- **Task file:** [001 Oracle login smoke](../tasks/001-oracle-login-smoke.md) is DRAFT for owner review. The approved task-draft change set includes the task file, `STATE.md`, and this log. No application code or batch live run is authorized by the task draft.
- **Check:** `corepack pnpm verify` passed with 9 tests and document checks; tracked-path check skipped because this workspace has no Git repository.
- **Task refinement for owner review:** A new message alone is insufficient when unrelated mail arrives. The draft now requires baseline ID, request time, exact recipient, and a verified sender domain for each posting before fetching its body. Unknown or multiple matching senders pause for manual review; the two observed sender domains are recorded in the task.

## Login runner live check — 2026-11-20

- **Owner scope:** Test the reusable login function on four supplied public Oracle postings with the designated test mailbox, stopping at the first form. No application fields, uploads, later pages, or submission were authorized.
- **Result:** UCM 6648, IP Global 2004975, DP World 28277, and Subaru 2406 all reached a visible `/apply/section/1` on final runs. UCM, IP Global, and Subaru used OTP; DP World entered directly. Initial attempts exposed consent/cookie label variants, Zoho's HTML-escaped recipient, and a post-Verify loading transition; the task handoff records these findings and safe outcomes. No OTP, message body, or raw page capture was saved in the repo.
- **Remaining:** Returning-candidate last-name and concurrent mail from the same sender domain were not exercised live. SEC-019 remains OPEN; no submission or live service configuration change occurred.

## Answer resolution pipeline and client flow — 2026-11-24

- **Owner direction:** Establish the end-to-end flow first (URL + client -> scan map -> resolution -> typed filler answer set) before refining advanced resolution algorithms, following the walking-skeleton principle.
- **Source rules confirmed:**
  - Resolution is restricted to required fields only ([ADR-025](decisions/ADR-025-required-question-scope.md)), with one explicit exception: Education and Experience repeatable cards must be populated for as many cards as mentioned in the candidate's parsed resume.
  - Read identity, contact (name, email, phone), education, work experience, and skills from `resume_parsed`.
  - **Location rule:** Explicitly exclude location from `resume_parsed`. Current address, state, city, and zip are taken from `client_profiles` and matched against `reference_metadata.oracle_us_locations` for exact Oracle combobox string formatting.
  - `clients_additional_info.company_email` is the Zoho application identity for Oracle login/OTP verification.
  - Legal facts, work authorization, and demographic self-identification are taken from `client_profiles` and `clients_additional_info`.
  - Historical verified client answers are queried from `question_bank`.
  - Remaining unresolved required questions go to Claude with prompt caching and untrusted question isolation. High-confidence answers (>0.80) are automatically upserted into `question_bank` with `source='ai'` so they persist permanently.
  - CA corrections update `question_bank` with `source='manual'` and `confidence=1.0`.
- **Task file:** [005 Answer resolution pipeline](../tasks/005-answer-resolution-pipeline.md) drafted for owner review. No live database migration or application code is authorized until approved.

## Job intake, Claude Haiku 5.5 resolution, and Oracle address cascade — 2026-11-25

- **Job intake & scan persistence:** Implemented `sync:jobs` (`src/jobs/job-sync.mjs`, `scripts/sync-jobs.mjs`) to assign sequential `job_<N>` keys from `oracle_jobs` into `jobs` and backfill `oracle_jobs`. Wired `oracle-scan-cli.mjs` to wait 20s for Oracle JET hydration and upsert scanned `FormMap` records directly into `public.form_templates`.
- **Resolution & Claude Haiku 5.5 (`> 0.70` gate):**
  - Reverse-parsed OpenStreetMap-style `client_profiles.full_address` strings into street, city, county, state, and 5-digit ZIP, matching against `reference_metadata.oracle_us_locations`.
  - Updated Tier 3 (`src/resolution/ai-resolver.mjs`) to use native `fetch` with GA prompt caching, `claude-haiku-5-5` with `thinking: { type: 'disabled' }`, `max_tokens: 4096`, and a `0.70` confidence cutoff (resolving 21 screening questions on `job_413` and saving them to `public.question_bank`).
  - Skipped duplicate `country-codes-dropdown*` `select` scan artifacts in `deterministic-mapper.mjs` when a composite `phone` field is present.
  - Authored `scripts/seed-phone-country-codes.mjs` (245 Oracle phone country code options) for the owner to run against the migrated AWS Postgres database.
- **Filler & Oracle address cascade architecture:**
  - Increased section hydration wait to 20s (`oracle-fill-cli.mjs`) and combobox option wait to 5s (`fill-controls.mjs`).
  - Treated `addressLine1` as free text (`fill` + `Tab`, because `Escape` clears uncommitted `cx-select` values).
  - Enforced cascading fill order (`Country` -> `Address Line 1` -> `Address Line 2` -> `ZIP Code` -> `City` -> `County` -> `State`) with a 3s post-ZIP/City cascade wait, skipping downstream fields already autofilled by Oracle, and verifying exact `reference_metadata` dropdown selections against Oracle's kept first token.

## Searchable >=500-option comboboxes — 2026-11-30

- **Observation:** Oracle JET virtualizes large searchable comboboxes (`School`, `License or Certificate`) to the first 500 alphabetical options until typed into, causing `test-answer-store.mjs` (`invalid_choice`) and Tier 2/3 `reconcileChoice` to reject valid values outside the first 500 items.
- **Owner rule:**
  - Optional repeatable sections (e.g. `Licenses & Certificates`) remain untouched even if sub-fields inside them are marked `required: true`.
  - In active repeatables (`Education` / `Experience`) and base fields, `>= 500`-option `select` fields are skipped when `required !== true`.
  - When `required === true`, `>= 500`-option `select` fields resolve through Tier 1 -> Tier 2 -> Tier 3 -> dashboard review (preserving `entryKey` for repeatables), save without closed-enum `options.includes(...)` rejection, and type dynamically during fill (`commitCombo`), capturing a screenshot and pausing if Oracle rejects or cannot match.
- **Implementation & verification:** Plan recorded in `docs/superpowers/plans/2026-11-30-searchable-500-option-comboboxes.md`. Updated `src/resolution/deterministic-mapper.mjs`, `src/resolution/resolve-pipeline.mjs`, `src/resolution/ai-resolver.mjs`, `src/resolution/bank-matcher.mjs`, and `src/oracle/test-answer-store.mjs` with unit tests. `corepack pnpm verify` passed (`19/19` test files, `136/136` tests).

## Onboarding name resolution & extensible Tier 1 field rules — 2026-11-30

- **Owner rules:**
  - Source `first_name`, `middle_name`, and `last_name` from `client_onboarding_details` first (falling back to `resume_parsed` only if blank) and compose `fullName` as `[firstName, middleName, lastName].filter(Boolean).join(' ')` so E-Signature `Full Name` always matches `First + Middle + Last`.
  - Maintain an extensible Tier 1 rules file (`src/resolution/field-rules.mjs`) for recurring required questions; start by mapping required `Preferred First Name` / `Preferred Name` to `candidate.identity.firstName`.
- **Implementation & verification:** Plan recorded in `docs/superpowers/plans/2026-11-30-onboarding-names-and-field-rules.md`. Updated `src/resolution/client-aggregator.mjs`, created `src/resolution/field-rules.mjs`, wired `resolveFieldRule` into `src/resolution/deterministic-mapper.mjs`, and added unit tests in `test/resolution/client-aggregator.test.ts` and `test/resolution/deterministic-mapper.test.ts`.

## Resume parser port & strict CLI lookups — 2026-11-30

- **Resume parser (`parse:resumes`):** Ported PDF-to-JSON resume parsing (`src/clients/resume-parser.mjs`, `scripts/parse-resumes.mjs`) using `pdf-parse` and Anthropic Messages API (`thinking: { type: 'disabled' }`, `max_tokens: 16384`, `stop_reason` reported on JSON parse errors), wired to `public.client_onboarding_details` and `public.resume_parsed` (`ON CONFLICT (applywizz_id) DO UPDATE`). Supports `--client`, `--file`, `--unparsed`, `--all`, `--dry-run`, and `--model`.
- **Strict CLI lookups:** Removed silent hardcoded fallbacks in `scripts/resolve-cli.mjs` (now queries `LOWER(applywizz_id) = LOWER($1)` and throws `missing_database_url` / `candidate_not_found` / `missing_resume_parsed` / `missing_client_onboarding` unless `--offline` is passed), `scripts/oracle-scan-cli.mjs` (throws `usage_url_or_job_key_required`), and `scripts/capture-posting.mjs` (throws `usage_url_required`). Plan in `docs/superpowers/plans/2026-11-30-resume-parser-and-strict-cli.md`.

## Human-paced repeatable fill & Milestone 1 end-to-end proof — 2026-11-30

- **Decisions & implementation:** Plans recorded in `docs/superpowers/plans/2026-11-30-filler-controls-and-client-mode.md` and `docs/superpowers/plans/2026-11-30-human-paced-repeatable-fill.md`. Updated `src/oracle/fill-controls.mjs`, `src/oracle/fill-phase.mjs`, and `scripts/oracle-fill-cli.mjs` for dynamic 2/3-part `datepicker`, `select` `multiple: true`, `--client` `company_email` lookup alongside `TEST_EMAIL`, `humanPace` (`humanType`/`humanClick`), overlay-safe datepicker selection, single-group repeatable preflight, non-datepicker-first repeatable writes, and `20s` post-login / `5s` post-`Next` waits.
- **Verification:** `77/77` unit tests (`test/fill-*`, `test/oracle-fill-cli.test.ts`, `test/resolution/`, `test/test-answer-store.test.ts`), `eslint`, `tsc`, `secretlint`, and doc checks passed. Live `TEST_EMAIL` dry-run on `job_413` (`eofe-82022`) completed `s1`–`s4` (`14`, `16`, `28`, `2` filled; `0` unmapped live) and stopped cleanly at `submit_visible` (`Submit` unclicked).

## Easy-Apply & email-gate login resilience — 2026-11-30

- **Observations (Playwright MCP live audit on `job_416` / `emvo-4790` & `job_415` / `fa-evmr-saasfaprod1-42147`):**
  - `job_416` routes to `/easy-apply/email` where `input#primary-email-0` (`type="email"`, `name="primary-email"`) is labeled `"What's your email?"` rather than `"Email Address"`, and renders a visible `#honey-pot-1` (`name="honey-pot"`).
  - After email/OTP/Last Name, `/easy-apply` (`"Let's make this quick"`) prompts for Resume/LinkedIn/Indeed import or `<a class="quick-apply-flow__manually--link">manually</a>` to redirect to `/apply/section/1`.
  - `job_415` renders a `"Cookie Consent Message"` dialog with plain `"Accept"` / `"Decline"` buttons.
- **Owner rule & implementation:** Plan in `docs/superpowers/plans/2026-11-30-login-flow-easy-apply-resilience.md`. Updated `src/oracle/login-phase.mjs`: `findEmailField` (`#primary-email-0` / `name="primary-email"` / `/email/i`, skipping `#honey-pot-1`), `isEmailPage` & `isApplicationSection` (`/easy-apply/` support), `dismissCookieBanner` (`/^Decline$/i`, `/^Accept$/i`), `clickNext` (`theme-color-1` chevron priority), and `isEasyApplyPage` + `clickManualApply` in `waitForState`/`loginPhase` so `loginPhase` always clicks `manually` and waits for `/section/1` before the 20s scan/fill hydration wait. `corepack pnpm verify` passed (`21` files, `158/158` tests).

## Location deny, prefill equivalence, and ZIP combobox scoping — 2026-12-01

- **Observations (Playwright MCP live audit on `job_413` & `job_414`):**
  - `job_414` triggered a native Chrome `"Know your location"` prompt and showed two spaced/unspaced ZIP options (`"75070, Mc Kinney, Collin, TX"` and `"75070, McKinney, Collin, TX"`) inside `#postalCode-27-listbox` (`aria-busy`).
  - `job_413` prefilled rows carry `.input-row--filled`; `cx-multi-select-input` reports `input.value === ""` while rendering selected text inside `.cx-multi-select`; phone country shows `"+1"`; `State` shows 2-letter `"WI"`; radio pills set `aria-checked="true"` + `.cx-select-pill-section--selected`; timeline cards render as `div[role="group"][data-profile-item-tile="true"].beautiful-timeline-item`.
- **Owner decisions & implementation:** Plans in `docs/superpowers/plans/2026-12-01-location-deny-and-prefill-handling.md` and `docs/superpowers/plans/2026-12-01-zip-combobox-disambiguation.md`.
  - Added `--deny-permission-prompts` and `permissions: []` in `src/oracle/browser-factory.mjs`, and removed synthetic `dispatchEvent('change')` from `humanType`.
  - Added `isControlPrefilledEquivalent` in `src/oracle/fill-controls.mjs` (always returning `false` for `file`) and `prefilledKeys` reporting in `src/oracle/fill-phase.mjs` and `scripts/oracle-fill-cli.mjs`.
  - Added heading/block-scoped repeatable summary-card and `inline-links` deduplication in `src/oracle/fill-phase.mjs`.
  - Scoped `commitCombo` to `aria-controls` + `aria-busy !== "true"` and added `cityHint`/`stateHint` + normalized-ZIP fallback (`pickComboCandidate`).
  - `corepack pnpm verify` passed (`21/21` files, `174/174` tests).

## Job 415 viewport centering, address cascade, Education dates, and tile deduplication — 2026-12-01/02

- **Observations (Playwright MCP live audit on `job_415` / `fa-evmr-saasfaprod1-42147`):**
  - Combobox popups use `role="grid"`, `role="row"`, `role="gridcell"`, and `.cx-select__list-item` (`#country-codes-dropdownphoneNumber-listbox`, `#region2-34-listbox`, `#city-32-listbox`, `#postalCode-36-listbox`).
  - In the US Address block, `State *` (`region2`) expects full state names (`"Kansas"` not `"KS"`), does not autofill other fields, and scopes `City *` and `Postal Code *`. `City *` (`"Overland Park"`) autofills `County *` (`"Johnson"`), reducing `Postal Code *` (`"66223"`) from 3 matches to 1 (`"66223, Overland Park, Johnson, Kansas"`).
  - Timeline Experience/Education tiles and inline Skills tiles both carry `[data-profile-item-tile="true"]`. Valid Experience tiles with optional `Job Title` blank show `"Unnamed Job Title"` + employer name; Education tiles show `"Bachelor’s degree"` (curly apostrophe) + school name without `Major`.
- **Owner decisions & implementation:**
  - `src/oracle/browser-factory.mjs`: Added ancestor-aware `centerInViewport(locator)` (compensating for sticky headers and inner scroll containers) and `5s` `boundingBox` timeout guard in `humanClick`.
  - `src/oracle/fill-controls.mjs`: Added `COMBO_OPTION_SELECTOR` (`[role="gridcell"]`, `.cx-select__list-item`), shared `clickComboOption` DOM `mousedown`/`mouseup`/`click` fallback, and `buildComboQueries` + `US_STATE_MAP` (`KS` ↔ `Kansas`, `Overland Park, KS` → `Overland Park`) with `2000ms` `humanPace` option settle.
  - `src/oracle/fill-phase.mjs`: Reordered `addressCascadeRank` to `Country → Address Line 1 → Address Line 2 → State → City → County → Postal Code`, added `openRepeaterForEntry` + `safeWriteError` wrapping for repeatables, and updated `isRepeaterEntryPrefilled` to match Experience by employer name only and Education by degree only (via `degreeTokens` synonyms).
  - `src/resolution/client-aggregator.mjs` & `src/resolution/deterministic-mapper.mjs`: Scanned `full_address` from the end for 5/6-digit postal codes, set August (`08`) end-month default and `-2y` (Master's) / `-4y` (Bachelor's) Education `startDate` derivation, and surfaced all missing required Experience/Education repeatable sub-fields in `unresolvedQuestions`.
  - `corepack pnpm verify` passed (`21/21` files, `195/195` tests).

## Multi-worker scanning, CSV intake, and DB-backed batch resolution — 2026-12-02

- **Multi-worker round-robin scanning (`docs/superpowers/plans/2026-12-02-round-robin-queue-scanning.md`):**
  - Implemented `src/oracle/scan-queue.mjs` (`interleaveByTenant`, `isTenantBlockError`, `runScanQueue`) with 3 ephemeral Playwright workers staggered at `0s`/`10s`/`20s`, 3 dedicated test mailboxes (`TEST_EMAIL_1..3`), `30s` per-tenant buffer, `30s` per-account cooldown, `5m` (`300_000ms`) per-job watchdog timeout, 2-strike host circuit breaker (`paused_tenant`), and `SIGINT` drain.
  - Added `sql/002_create_scan_runs.sql` (`public.scan_runs`, `public.scan_run_items`, owner-applied per ADR-047) and extended `scripts/oracle-scan-cli.mjs` with `--url`, `--job-key`, `--range`, `--unscanned`, `--limit`, `--skip-failed`, `--force`, `--workers`, `--headed`, `--dry-run`, and `--resolve`.
  - Live 3-worker batch scan on `job_410`–`job_416` (`runId: d046f9ec-962a-4e82-a7ca-02c43949ec7a`) completed **6/7** (`job_410`–`job_415` succeeded and saved to `public.form_templates`; `job_416` failed with `easy_apply_redirect_timeout` on `/easy-apply`).
- **CSV job intake (`import:jobs`):**
  - Added `*.csv` to `.gitignore`, `parseCsvRows` + `importOracleJobsCsv` to `src/jobs/job-sync.mjs`, and `scripts/import-jobs-csv.mjs` (`corepack pnpm import:jobs`) to insert new `(applywizz_id, job_url)` rows from `oracle_jobs.csv` into `public.oracle_jobs` before `corepack pnpm sync:jobs`. Owner's live import processed `49` CSV rows (`44` inserted, `5` existing skipped).
- **Client-grouped batch resolution & DB-backed viewer (`docs/superpowers/plans/2026-12-02-multi-client-batch-resolution.md`):**
  - Added `sql/003_create_resolved_answers.sql` (`public.resolved_answers`, unique `(job_key, applywizz_id)`), `src/resolution/resolved-answers-store.mjs`, and `src/resolution/batch-resolver.mjs`.
  - Groups linked pairs by `applywizz_id`, loads candidate data once, runs Tier 1+2 locally per form, deduplicates and chunks Tier 3 Claude calls at `35` questions/call (`>= 0.70` cutoff), and upserts `resolved_answers` (`ready` vs `needs_review`).
  - Extended `scripts/resolve-cli.mjs` (`--job-key`, `--range`, `--client`, `--all-pending`, `--force`, `--dry-run`) and `scripts/serve-viewer.mjs` + `tools/form-viewer/index.html` (`GET`/`PUT /api/resolved-answers`, `[UNRESOLVED]` highlighting, and in-place Save syncing manual edits to `public.question_bank`).
  - Next milestone focus: connect `scripts/oracle-fill-cli.mjs` to `public.resolved_answers` for DB-backed and multi-client dry-run filling.

## 3-mode DB-backed fill queue, login/resolution refinements, and live `job_420` proof — 2026-12-02/03

- **3-mode DB-backed fill queue (`docs/superpowers/plans/2026-12-02-multi-client-fill-queue.md`):**
  - Added `sql/004_create_fill_runs.sql` (`public.fill_runs`, `public.fill_run_items`, owner-applied per ADR-047), `src/oracle/fill-db.mjs` (loading `ready` + `needs_review` rows from `resolved_answers` and updating status to `filled` | `blocked`), and `src/oracle/fill-queue.mjs` (round-robin client+tenant interleaving, `0s`/`10s`/`20s` stagger, `30s` worker gap, `60s` per-client cooling-off, `30s` tenant buffer, `10m` (`600_000ms`) timeout, 2-strike host circuit breaker, and `SIGINT` drain).
  - Updated `scripts/oracle-fill-cli.mjs` for Mode 1 (`--answer-set --url`), Mode 2 (`--client --job-key|--url`), and Mode 3 (`--range`), capturing per-page PNGs through `submit_visible` and saving safe local batch logs in `.diagnostics/fills/`.
- **Resilience & throughput fixes:**
  - `src/oracle/login-phase.mjs`: Updated `clickManualApply` (`standard_flow_link` + DOM `.click()` fallback) and added fast-fail detection for `W4S-101` / `Blocked by WAF4SaaS` (`oracle_service_error`) and hCaptcha (`captcha_detected`).
  - `src/oracle/test-answer-store.mjs`: Updated `postingKeyFromUrl` to accept alphanumeric requisition IDs (e.g. `PF2026000273`).
  - `scripts/oracle-fill-cli.mjs`: Fixed `prepareFileAnswers` to pass `ctx.store.directory` so `downloadTestFile` writes to `<store.directory>/files/` and bumped fill timeout from `5m` to `10m`.
  - `src/resolution/deterministic-mapper.mjs`: Restricted Experience and Education repeatable sub-fields to `required: true` only (`53/53` resolution tests passing).
  - `src/clients/client-sync.mjs` & `scripts/sync-clients.mjs`: Bounded `sync:clients` concurrency to `5` with a `1000ms` pause between batches (`4/4` tests passing).
- **Live proof:** Owner ran `corepack pnpm fill:dry-run --client AWL-30849 --job-key job_420 --headed` and confirmed success (`submit_visible`, Submit unclicked).

## Owner dashboard direction — 2026-12-03

- **New batch evidence from owner:** 44 new URL rows represented 17 unique URLs. Nine scans succeeded; one Easy Apply failure was subsequently fixed; three met CAPTCHA; one lacked OTP; one loaded very slowly; and two opening failures were suspected, not confirmed, to involve IP request limits. The nine scans mapped to 19 client–posting pairs, with nearly complete answer coverage. One selected dry-run fill reached the end without submission. These are owner-reported results, not independently re-run here.
- **Approved local scope:** An owner-only pair sidebar, in-place answer Save, manual bank upserts, Save-as-review, current-review-only dry-run fill, fixed command dialogs with exact target preview, one dashboard run at a time, and database-backed safe run history. Railway and CA access follow later. The owner reported moving the single PostgreSQL database to AWS with unchanged schema and updating the local `.env` URL.
- **Scope clarification:** This local owner dashboard does not include Supabase Auth login, CA access, Apply-to-queue behavior, Railway deployment, or production submission. The earlier Stage 5 dashboard and Apply design remains future work, not current implementation.
- **Source-order decision:** A matching `source='manual'` correction overrides a mapped resume/client fact for that question on the next resolution. Repeated entries must match employer or school context. See [ADR-063](decisions/ADR-063-manual-correction-override.md).

## Dashboard startup follow-up — 2026-12-03

- The owner reported applying `sql/005_owner_dashboard.sql` and then saw the old viewer unchanged. Diagnosis found the already-running server had loaded code that failed to initialize its PostgreSQL pool. The project dependency and module lookup were fixed; a direct AWS query and a fresh viewer endpoint returned 48 linked pairs.
- The existing viewer must be stopped and restarted with `corepack pnpm viewer`. The owner has not yet confirmed the refreshed UI, selected-pair review, or dashboard dry-run. See [RUNBOOK.md](RUNBOOK.md), [Task 006](../tasks/006-owner-dashboard.md), and [ADR-064](decisions/ADR-064-aws-postgres-runtime.md).

## Dry-fill eligibility, login/OTP fixes, stealth alignment, and Oracle `@applywizard.ai` throttling diagnosis — 2026-12-07

- **Direct `unresolved = 0` fill eligibility & block-scoped repeatables (`docs/superpowers/plans/2026-12-07-dry-fill-gate-and-repeatables.md`):**
  - Updated `src/oracle/fill-db.mjs`, `scripts/oracle-fill-cli.mjs`, `src/dashboard/commands.mjs`, `src/resolution/resolved-answers-store.mjs`, and `tools/form-viewer/index.html` so any `resolved_answers` pair with `unresolved_questions = []` (`status IN ('ready', 'filled', 'blocked')`) and a matching `scan_digest` is eligible for both `DRY_FILL=true` dry-runs and `DRY_FILL=false` single-pair `--submit` / dashboard Apply without requiring a prior manual Save click (`reviewed_*_digest` validated when `reviewed_at` is set).
  - Removed pre-click failure blocks: `assertNoSubmissionAttempt` now blocks only clicked/confirmed/unknown submissions (`clicked_at IS NOT NULL OR submission_outcome IN ('submitted','success','unknown')`), while `createSubmissionAttempt` marks prior unclicked failures with `retry_reason='pre_click_retry'` and `oracle-fill-cli.mjs` preserves `'ready'` on dry-run failure. Recorded in [ADR-065](decisions/ADR-065-env-gated-single-pair-submission.md) and [Task 007](../tasks/007-submission-gate-and-outcome-log.md).
  - Replaced hardcoded `REPEATER_BUTTONS` in `src/oracle/fill-phase.mjs` with `triggerButtonText` + `context.heading` matching, scoped non-modal repeatable forms inside the triggered block, and guarded extraction with `data-fill-repeater-scope="active"`. Verified `68/68` fill/dashboard tests, `13/13` viewer tests, `lint`, `typecheck`, `secrets`, `docs:check`, and `fill:dry-run --dry-run` (`24` pairs -> later `31` pairs across `job_414..job_452`).
- **Login gate, 75s OTP resend, 60s queue cooldowns, and stealth browser alignment:**
  - Headless `job_454` retry exposed Oracle reusing the `"Confirm Your Identity"` heading on `"We first need to verify your last name."` (`Last Name *`), causing `waitForState` in `src/oracle/login-phase.mjs` to misclassify `last_name` as `otp` and poll for 180s. Reordered `waitForState` to detect `Last Name` first, added a 75s single `"Send New Code"` retry in `pollCode`, raised Zoho fetch timeout (`MAIL_TIMEOUT_MS = 20_000`) so transient Zoho timeouts/5xx recover within the poll loop, enforced `60_000ms` tenant buffers (`scan-queue.mjs`, `fill-queue.mjs`) and `60_000ms` scan account cooldown, and prioritized candidate `last_name` over `ORACLE_TEST_SURNAME` in `resolveFillIdentity`.
  - Updated `src/oracle/browser-factory.mjs` to remove the stale `Chrome/131` `userAgent` + `sec-ch-ua` `extraHTTPHeaders` mismatch against installed Chrome `158` and the hardcoded `America/New_York` timezone override, deriving headless UA dynamically from `browser.version()`. Verified `36/36` tests (`test/browser-stealth.test.ts`, `test/oracle-login-phase.test.ts`), `67/67` queue/CLI/login tests, `lint`, `typecheck`, `secrets`, `docs:check`, and `paths:check`.
- **Oracle OTP delivery bottleneck isolated (`@applywizard.ai` throttling/suppression):**
  - Network traces on live dry-runs (`DRY_FILL=true`) confirmed Playwright `POST .../recruitingCEVerificationTokens` returns `HTTP 201` (`ChallengeFlag: true`, `AttemptsRemaining: 3`, no `_abck` block; repeated retries on one pair hit `400 ORA_URL_LOCKED`), yet zero Oracle OTPs arrived in Zoho Inbox, Spam, or Admin Quarantine for `@applywizard.ai` after `12:33:35Z` (`18:03 IST`), while non-Oracle ATS emails delivered normally.
  - Owner confirmed that a **Normal Chrome Incognito** attempt on an unlocked Oracle tenant also produced no OTP in `@applywizard.ai`, whereas a separate non-`@applywizard.ai` email received OTPs — ruling out Playwright bot detection and pointing to Oracle outbound throttling/suppression of `@applywizard.ai`. Recorded five preventive hardening items in [BACKLOG.md](BACKLOG.md).
