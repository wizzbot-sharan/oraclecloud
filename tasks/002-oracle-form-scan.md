Status: DRAFT

# Task: Reusable Oracle form field scanner and visual review dashboard

## Why and scope

- **Result:** A production-grade reusable scanner (`src/oracle/scan-phase.mjs`) that inspects any Oracle Recruiting Cloud application after `loginPhase`, extracts 100% of questions, input controls, options, conditional question trees, and repeatable sub-forms into a normalized schema, and presents them in a local Visual Review Dashboard (`tools/form-viewer/`) mimicking Oracle HCM for manual verification before answer resolution.
- **In scope:**
  - Dynamic topology detection: Single-Page Application (SPA) vs. Multi-Page Wizard.
  - Visibility-scoped field extraction: `.apply-flow-section`, `fieldset.address-form__group`, text inputs, textareas, `cx-select` dropdowns, `.datepicker-row` composite pickers, and `cx-select-pills` radiogroups.
  - Active conditional question tree discovery: probes screening radios, toggles options, and captures revealed child fields.
  - Dynamic repeatable extraction: detects both Oracle Digital Assistant (ODA) work-summary modals and structured Knockout/React timeline forms (`timeline-form-builder`, `profile-item-content`), catalogs all sub-fields (e.g. the 17 experience and 26 education fields), and safely dismisses via `button.cancel-btn`.
  - Multi-page section traversal: advances via visible `Next` buttons across all sections until the terminal `Submit` boundary is reached.
  - Permanent Submission Gate: identifies `Submit` as a terminal boundary and strictly never clicks it.
  - Local Visual Review Dashboard: interactive standalone viewer that loads scanned form maps, renders authentic Oracle HCM styling, simulates conditional reveals, and previews repeatable modals.
- **Out of scope:** Submitting applications to Oracle (global gate locked), client PII, resume parsing, and Claude answer resolution.
- **References:** [docs/ORACLE_FORM_SPEC.md](../docs/ORACLE_FORM_SPEC.md), [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md), [docs/DATA_MODEL.md](../docs/DATA_MODEL.md), [docs/TESTING.md](../docs/TESTING.md).

## Choices for owner approval

- **Architecture:** Implement `src/oracle/scan-phase.mjs` as a modular library with unit-testable sub-extractors, paired with a zero-dependency static local dashboard (`tools/form-viewer/`) powered by a lightweight Node script.
- **Storage representation:** Produces a versioned JSON `FormMap` adhering to the `job_form_maps` and `form_questions` relational schemas in `docs/DATA_MODEL.md`.
- **Selected:** Modular scan engine + zero-dependency visual reviewer.

## Acceptance criteria

- [x] `scanFullApplication(page)` reliably extracts 100% of visible form fields across both SPA (e.g. Vertiv/Carrier) and Multi-Page (e.g. American Express) flows.
- [x] Active conditional branches are catalogued: selecting "Yes" discovers nested child fields and attributes them to the parent question.
- [x] Dynamic repeatables are probed and catalogued: both ODA textareas and structured 17+ field timeline builders are extracted and dismissed via `Cancel` without form corruption.
- [x] Multi-page wizards advance sequentially via visible `Next` buttons, respecting visibility scoping.
- [x] The terminal `Submit` button is recognized as the stopping boundary and is never clicked.
- [x] Visual Review Dashboard loads scanned JSON maps and allows interactive inspection, conditional toggle testing, and metadata viewing.
- [x] Synthetic unit tests in `test/oracle-scan-phase.test.ts` verify extraction across fixture DOMs without network access.
- [x] `corepack pnpm verify` passes with 0 lint, typecheck, or doc errors.

## Test plan

- **Automated:** Focused unit tests in `test/oracle-scan-phase.test.ts` exercising static inputs, datepickers, pill radios, dropdowns, conditional reveals, and repeatable sub-forms against sanitized DOM fixtures.
- **Manual Live Proof:** Run scanner against Vertiv and American Express; open Visual Review Dashboard (`pnpm viewer`) to visually verify question rendering and conditional unfolding.
- **Evidence:** Scanned JSON form maps and diagnostic screenshots saved in `.diagnostics/`; no client PII.

## Handoff

- **Status:** IMPLEMENTED; CONDITIONAL LIVE VALIDATION PENDING
- **Changes and checks completed:** Created `src/oracle/scan-phase.mjs`, `scripts/oracle-scan-cli.mjs`, `tools/form-viewer/index.html`, `scripts/serve-viewer.mjs`, and unit tests in `test/oracle-scan-phase.test.ts`. Added `"scan"` and `"viewer"` scripts to `package.json`. Full verification suite `corepack pnpm verify` (23 unit tests, TypeScript, ESLint, doc status/size) passed with 0 errors.
- **Blockers and next action:** Ready for review. User can run `pnpm viewer` to inspect the dashboard. Next task is Task 003 (Answer Resolution engine).

## Viewer correction — approved 2026-11-22

- **Objective:** Every valid `*-form-map.json` saved by the scan CLI under `.diagnostics/scans/` appears in the local viewer after refresh, including its sections, base fields, conditional branches, and repeatables. An empty directory shows an honest empty state.
- **Choice:** Serve a read-only scan-list endpoint from the existing local server and render the existing FormMap schema in the viewer. This keeps scan output as the source of truth; hand-maintained example data would drift from actual scans.
- **Approved change set:** `scripts/serve-viewer.mjs`, `tools/form-viewer/index.html`, focused viewer tests, and this task handoff. The owner approved connecting the viewer to saved scan maps after reviewing the Howmet scan. No live Oracle, mailbox, database, or submission action is involved; the global submission gate stays closed.
- **Checks:** Test empty and populated scan responses, malformed file handling, and viewer rendering of base fields, conditional reveals, and repeatables; run focused tests and local lint/typecheck. Keep the current scanner and its output untouched. If a scan is malformed, omit it from the list and report the issue locally.
- **Rollback:** Revert only this viewer correction change set; saved scan JSON remains unchanged.
- **Result:** The viewer now lists every valid saved scan map on refresh and renders recorded base fields, conditional reveals, repeatable subforms, and sections. It labels uncaptured dropdown choices instead of inventing them. The existing Howmet 118941 map loaded in a local browser; expanding its referral branch showed the recorded follow-up field. Two focused loader tests passed, including empty and multiple-map cases; ESLint, TypeScript, document, and path checks passed. Scanner field completeness remains unverified against the live form.
- **Next action:** Open `corepack pnpm viewer`, choose a scan, and compare its recorded fields and choices with the live Oracle form before marking that scan verified.

## Scanner correction — approved 2026-11-23

- **Observed issue:** Howmet 118941 scan omitted the telephone input, 13 styled checkbox controls and their race grouping, and three visible Add forms. Live read-only inspection confirmed a country-code combobox plus separate telephone input, hidden native checkboxes within visible rows, and Experience/Education/Language triggers; Experience opened a structured subform. Login reached the route before form controls mounted, so inspection waited for hydration.
- **Choice and scope:** Keep the existing scanner and correct these three extraction paths. Represent phone as a composite with two parts; represent multi-option checkboxes as a group and other checkboxes as individual fields; scope repeatable subfields to the opened form and fail visibly if probing fails. Update `src/oracle/scan-phase.mjs`, `test/oracle-scan-phase.test.ts`, `tools/form-viewer/index.html`, and this handoff. The owner accepted this focused approach on 2026-11-23 after the diagnosis.
- **Checks and external effects:** Add red-capable synthetic browser tests, run focused tests and `corepack pnpm verify`, then rescan only public Howmet 118941 with the dedicated test mailbox and visually compare the viewer. Login may accept Oracle terms and request an OTP. No client identity, application answers, upload, submission, database, or live service configuration change. The global submission gate remains closed.
- **Rollback:** Revert only this correction if the live form does not match. Keep the old scan map as evidence until a reviewed replacement exists.
- **Implementation and live check:** Synthetic phone/checkbox and repeatable tests failed before the change and pass after it. A selected Howmet 118941 rescan on 2026-11-23 produced one composite phone with two parts, eight standalone checkboxes, one checkbox group with five race choices, and three repeatables (Experience 6 subfields, Education 3, Language 7). The old map was copied to `/private/tmp/howmet-118941-form-map-before-correction.json` before the rescan. No answer, upload, or submission action was made.
- **New blocker:** The new map has zero conditional branches, whereas the earlier scan recorded four; the previously revealed fields are now in its base fields. This may reflect persisted test-candidate form state, but the cause is not yet proven. The scanner's current baseline-difference method cannot reliably attribute a branch already visible at scan start. Do not mark this scan complete or proceed to answer resolution until conditional attribution is investigated and reviewed.

## Conditional-state correction — approved 2026-11-23

- **Owner confirmation:** The earlier scan left a trigger option selected, and Oracle retained that action for the test candidate. New validation will use a new posting link supplied by the owner after this code update.
- **Selected change set:** Update this task file, `src/oracle/scan-phase.mjs`, `test/oracle-scan-phase.test.ts`, and `tools/form-viewer/index.html`. Detect a branch when its trigger is already selected, remove its revealed fields from the base-field list, and show in the viewer that it was active at scan start. For a previously selected option, restore it after probing. On an initially unanswered question, returning to a neutral option can still leave that answer stored by Oracle; record this limitation rather than implying the scan is side-effect-free.
- **Checks:** Focused synthetic browser tests for preselected Yes, preselected No, and initially unanswered branches; verify stable base/conditional field placement and viewer presentation; run `corepack pnpm verify`. No live Oracle run, OTP request, or submission until the owner supplies the new link. The global submission gate stays closed.
- **Rollback:** Revert this four-file correction if the new-link review finds a mismatch. Keep both historical Howmet scan results as unverified evidence.
- **Implementation result:** Synthetic tests first reproduced the missed preselected-Yes branch, the missing `initiallyActive` marker, and an unanswered probe left open. The scanner now briefly selects No to establish a baseline when Yes was already selected, records the newly revealed fields, restores an existing selection, and removes already-active child fields from base fields. For an initially unanswered Yes/No question it closes the probed branch with No; Oracle may retain that No. The viewer labels and opens branches active at scan start. A local browser check confirmed that presentation and collapse behavior.
- **Checks and next action:** `corepack pnpm verify` passed with 30 tests plus lint, typecheck, secret, document, and path checks. No new live Oracle scan was run for this correction. Await the owner's new public posting URL, then run one selected scan and compare the viewer with the live application before marking coverage verified.
- **Selected new-link check, 2026-11-23:** Owner supplied public posting 34429 on the `erqh.fa.us2.oraclecloud.com` tenant. `corepack pnpm scan --url <selected public URL>` stopped in `loginPhase` with `oracle_service_error` before field extraction. One bounded diagnostic retry confirmed a visible Oracle toast, "Something went wrong. Try again later.", at `/sites/CX_1001/job/34429/apply/email`. No form map for this posting was saved and no application fields or submission controls were used. The underlying Oracle rejection is unknown; the generic toast does not prove email-domain restriction. Next: inspect the login error with an authorized test identity or obtain another posting that reaches the application form; then run the pending scanner/viewer comparison.

## Stealth browser factory and human action implementation — approved 2026-11-23

- **Objective:** Eliminate high-confidence bot-detection signals (`navigator.webdriver: true`, `HeadlessChrome` user agent, empty plugins, missing `window.chrome`), provide persistent browser profile caching across runs, and introduce humanized interaction timing and mouse hover before clicks.
- **Approved change set:**
  - `src/oracle/browser-factory.mjs`: Centralized browser factory launching with `--disable-blink-features=AutomationControlled`, desktop Chrome Client Hints, `channel: 'chrome'` support with fallback, persistent user-data cache profile, and human action helpers (`humanType` with 60–140ms jitter and blur/change dispatch, `humanClick` with smooth mouse movement and hover).
  - `test/browser-stealth.test.ts`: Focused unit tests verifying `navigator.webdriver !== true`, realistic User-Agent, `window.chrome`, `navigator.plugins >= 3`, and typing jitter.
  - `src/oracle/login-phase.mjs`: Adopted `humanType`, `humanClick`, Oracle JET hydration settle wait, and network error response listener logging HTTP status code/payload on failure.
  - `scripts/oracle-scan-cli.mjs` and `scripts/oracle-login-smoke.mjs`: Consumed `createStealthContext` with `--headed` and `--clean-profile` flags.
- **Verification:** `corepack pnpm verify` passed with 33 unit tests (3 stealth browser, 8 scanner, 11 login phase, 9 enforcement, 2 viewer), 0 ESLint errors, 0 TypeScript errors, secret scans, document checks, and path checks.
- **Next action:** Execute a live scan with `createStealthContext` on the target Oracle posting; verify whether the stealth profile cleanly advances past `/apply/email`.

## Progressive scroll-until-apply navigation — approved 2026-11-23

- **Observed issue:** The Atlantic Health posting failed with `browser_error` because the Apply button was below the viewport fold and timed out waiting for direct visibility.
- **Approved change set:**
  - `src/oracle/login-phase.mjs`: Updated `clickApply` with an iterative progressive wheel-scrolling search (250–450px steps, 350–700ms human dwell pauses) checking across multiple standard Oracle CX selectors, with `unknown_state` domain error mapping.
  - `src/oracle/browser-factory.mjs`: Added `scrollIntoViewIfNeeded` and explicit timeout options in `humanClick`.
  - `test/browser-stealth.test.ts`: Added synthetic below-fold scroll-and-click test.
- **Verification:** `corepack pnpm verify` passed with 34 unit tests, 0 lint/typecheck errors, secret, and doc checks.
- **Next action:** Re-run smoke runner against Atlantic Health to confirm seamless navigation to `/apply/email`.

## Control-gap repair — approved 2026-11-24

The owner approved the BNY/Shelby gap repair in the [implementation plan](../docs/superpowers/plans/2026-11-24-oracle-control-gaps.md). Synthetic scanner fixtures now capture a three-option `div` radio group, a standalone checkbox with no name or ID, and an inline additional-links group. Existing race, title, and career-repeater fixtures still pass. Live rescans of the selected BNY and Shelby postings completed: BNY's new map contains one inline links group and the marketing checkbox; Shelby's contains one inline links group, the marketing checkbox, and disability status with exactly three options. The first Shelby rescan exposed prompt text as a false radio option; a focused fixture and second correction removed it. The prior maps were overwritten by these rescans; the external audit and chat report remain the historical comparison. Full visual review of all fields and a fresh-posting fill remain pending.

## Easy-Apply & email-gate login resilience — 2026-11-30

- Updated `src/oracle/login-phase.mjs` per [2026-11-30-login-flow-easy-apply-resilience.md](../docs/superpowers/plans/2026-11-30-login-flow-easy-apply-resilience.md) for `/easy-apply/email` (`findEmailField` targeting `#primary-email-0` while skipping `#honey-pot-1`), plain `"Decline"`/`"Accept"` cookie dialogs, icon-only `Next`, and `/easy-apply` -> `clickManualApply` (`a.quick-apply-flow__manually--link`) redirect to `/apply/section/1` before the 20s scan/fill wait (`17/17` login tests; `158/158` full suite passing). Live `job_416` (`emvo-4790`) re-scan pending.

## Fresh posting scan and viewer check — 2026-11-24

The owner supplied posting `ibtcjb-44354` for a new test. Login and scan completed on a four-page wizard and saved `.diagnostics/scans/ibtcjb-44354-form-map.json`: 36 base fields, four repeatable groups (three career groups, one inline links group), and one conditional branch. The final page map contains the race group, three-choice disability question, marketing consent, and signature field. A read-only check of the already-running loopback viewer selected this scan, rendered the link and final-page controls, and saw no page errors. The owner will compare all fields visually in the viewer; no fill or Submit action was taken. The audit script's previously reported lint/type issues were corrected under the owner's approval, and `corepack pnpm verify` passed 80 tests and all configured checks.

## Multi-worker round-robin queue scanning — approved 2026-12-02

- **Plan:** [2026-12-02-round-robin-queue-scanning.md](../docs/superpowers/plans/2026-12-02-round-robin-queue-scanning.md).
- **Changes completed:**
  - `sql/002_create_scan_runs.sql`: Owner-applied migration creating `public.scan_runs` and `public.scan_run_items`.
  - `.env.example`: Documented `TEST_EMAIL_1..3` and optional `ORACLE_TEST_SURNAME_1..3`.
  - `src/jobs/job-sync.mjs` + `test/jobs/job-sync.test.ts`: Added `parseJobKeyRange`, `getJobsByRange`, `getUnscannedJobs`, `createScanRun`, `recordScanRunItem`, and `finishScanRun`.
  - `src/oracle/scan-queue.mjs` + `test/oracle/scan-queue.test.ts`: Implemented `interleaveByTenant`, `isTenantBlockError`, and `runScanQueue` (3 workers staggered `0s`/`10s`/`20s`, 30s per-tenant buffer, 30s per-account cooldown, 5m job timeout, 2-strike host circuit breaker, `SIGINT` drain).
  - `scripts/oracle-scan-cli.mjs` + `test/oracle-scan-cli.test.ts`: Wired `--url`, `--job-key`, `--range`, `--unscanned`, `--limit`, `--skip-failed`, `--force`, `--workers`, `--headed`, `--dry-run`, shared `pg.Pool`, incremental `form_templates` upserts, `scan_runs` logging, and batch JSON reports.
- **Next action:** Owner applies `sql/002_create_scan_runs.sql`, populates `TEST_EMAIL_1..3` in `.env`, and tests `corepack pnpm scan --unscanned --limit 5 --dry-run` before a live batch scan.
- **Live 7-job batch scan (2026-12-02):** `corepack pnpm scan --range job_410..job_416` (`runId: d046f9ec-962a-4e82-a7ca-02c43949ec7a`, 3 workers) completed **6/7** (`job_410`–`job_415` succeeded and upserted to `public.form_templates`; `job_416` failed with `easy_apply_redirect_timeout` on `"Let's make this quick"`). Added `--resolve` flag on `scan` to chain succeeded `job_key`s into `resolveLinkedBatch`, plus `corepack pnpm import:jobs` (`scripts/import-jobs-csv.mjs`) for `oracle_jobs.csv` -> `public.oracle_jobs`.

## Scanner resilience and generic repeatables — approved 2026-12-07

- **Approved change set:** `src/oracle/login-phase.mjs`, `src/oracle/scan-phase.mjs`, `test/oracle-login-phase.test.ts`, `test/oracle-scan-phase.test.ts`, and this task record, plus a bounded live re-scan check on failed jobs (`DRY_FILL=true`).
- **Changes:** Scoped generic `Close`/`Dismiss` in `dismissCookieBanner` to cookie/consent containers (ignoring MapLibre/Mapbox close buttons), added `job_unavailable` and `portal_redirect` fast-fail checks, broadened hCaptcha challenge iframe detection in `checkBlockedOrCaptcha`, reduced `scanFullApplication` multi-page `Next` wait from `20s` to `5s` (keeping `20s` for Section 1), and generalized `extractRepeatableSubForms` for `Add <Entity>` repeatables with safe skip on non-repeatable buttons.

## Targeted conditional probing — approved 2026-12-07

- **Plan:** [2026-12-07-conditional-probing.md](../docs/superpowers/plans/2026-12-07-conditional-probing.md).
- **Changes:** Increased conditional option settle wait to `1000ms` in `extractConditionalTrees`, added non-Yes/No radio probing (`2..5` options, excluding title/EEO prompts), and added `extractSelectConditionals` for small screening `select` dropdowns (`2..10` options, excluding address/phone/multi-select/EEO).

## Login state order, 75s OTP resend, 60s queue cooldowns, and stealth UA alignment — 2026-12-07

- **Changes:** Fixed `waitForState` in `src/oracle/login-phase.mjs` so Oracle's `"Confirm Your Identity"` + `Last Name *` gate routes to `last_name` instead of timing out in `otp_polling`; added single 75s `"Send New Code"` retry and resilient `20_000ms` Zoho poll handling (`502`/timeout recovery); raised `scan-queue.mjs` / `oracle-scan-cli.mjs` `tenantBufferMs` and `accountCooldownMs` to `60_000ms`; updated `src/oracle/browser-factory.mjs` to align headless UA dynamically with `browser.version()`, drop forced `Chrome/131` `sec-ch-ua` headers, drop hardcoded `America/New_York` timezone, and preserve native `navigator.languages`.
- **Verification & blocker:** `36/36` stealth/login tests, `67/67` login/queue/CLI tests, `lint`, `typecheck`, `secrets`, `docs:check`, and `paths:check` pass. Live scans/tests with `@applywizard.ai` remain blocked on Oracle outbound OTP suppression (`POST 201 recruitingCEVerificationTokens` succeeds, but no mail arrives in Zoho Inbox, Spam, Quarantine, or Normal Chrome Incognito); `ORACLE_TEST_SURNAME_1..3` in `.env` also need values when testing existing-candidate accounts.
