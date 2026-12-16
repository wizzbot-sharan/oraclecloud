New chat? Read this file, then docs/INTERVIEW_LOG.md, then resume the current stage. Do not re-ask confirmed decisions.
Status: DRAFT

# Project state

- **Phase/current stage:** Milestone 2 (Multi-client dry-run pipeline), local dashboard, and activity logging on `main`. Viewer command feedback and database health checks are repaired locally. Blocked on Oracle outbound OTP throttling/suppression for `@applywizard.ai`. Railway is deferred pending the next approved stage.
- **Date:** 2026-12-16 (Asia/Kolkata).

## Done

- Stage 1 product/scope confirmed: [PRD](docs/PRD.md), ADR-001–012.
- Stage 2 architecture/data confirmed: [architecture](docs/ARCHITECTURE.md), [data model](docs/DATA_MODEL.md), ADR-013–023.
- Stage 3 answer resolution confirmed: [answer policy](docs/ANSWER_RESOLUTION.md), ADR-025–033.
- Stage 4 security/compliance confirmed: [security](docs/SECURITY.md), [compliance](docs/COMPLIANCE.md), ADR-034–042.
- Stage 5 workflow confirmed: [workflow](docs/WORKFLOW.md), [testing](docs/TESTING.md), [environments](docs/ENVIRONMENTS.md), [deployment](docs/DEPLOYMENT.md), [runbook](docs/RUNBOOK.md), [roadmap](docs/ROADMAP.md), ADR-043–052.
- Plan amendments recorded: [ADR-024](docs/decisions/ADR-024-enforcement-design-and-state-handoff.md) ([enforcement candidates](docs/ENFORCEMENT.md), [interview log](docs/INTERVIEW_LOG.md)) and [ADR-053](docs/decisions/ADR-053-compress-foundation-stages-for-walking-skeleton.md) (deferred skills in [backlog](docs/BACKLOG.md)).
- Stage 6 agent protocol confirmed: [AGENTS.md](AGENTS.md), [task template](tasks/_TEMPLATE.md), [PR template](.github/PULL_REQUEST_TEMPLATE.md), [ADR-054](docs/decisions/ADR-054-agent-approval-and-session-protocol.md). `CLAUDE.md` was removed at the owner's request.
- Stage 7 written: [session-handoff](skills/session-handoff/SKILL.md), [plan-before-code](skills/plan-before-code/SKILL.md), ADR-055/056. `project-rules` deferred: [ADR-057](docs/decisions/ADR-057-defer-project-rules-skill.md).
- Stage 8 local tooling and enforcement written: [tooling](docs/TOOLING.md), [enforcement](docs/ENFORCEMENT.md), [ADR-058](docs/decisions/ADR-058-minimal-tooling-and-mcp-boundaries.md). `corepack pnpm verify` passed; 10 negative proofs passed; frozen install passed.
- Stage 9 builder/reviewer prompts written: [roles](docs/AGENT_ROLES.md), [ADR-059](docs/decisions/ADR-059-parallel-chats-and-review-ownership.md). Parallel builders use separate worktrees after Git setup; the integrator owns shared state.
- Stage 10 consistency audit written: [foundation audit](docs/FOUNDATION_AUDIT.md). Stale pointers corrected; five remaining gaps recorded. No application code. [Task 009](tasks/009-verification-skill.md) adds and proves an isolated synthetic saved-form and dummy-answer browser flow; no database or Oracle actions. Evidence remains in the system temporary directory after cleanup.
- Deep interactive exploration completed across Carrier and American Express: proved active conditional branching (up to 9 revealed fields on "Yes"), ODA work summary dialogs on repeatables, and visibility-scoping traversal.
- [Security issue register](docs/SECURITY_ISSUES.md) tracks findings; all project documents remain DRAFT, not APPROVED.
- [Task 008 viewer command follow-up](tasks/008-dashboard-activity.md): Safe CLI failure codes, real database health, and refreshed expanded run output implemented. All seven buttons produced previews in an isolated local browser, and an eligible-pair dry-fill preview responded with `DRY_FILL=true`; no command run was started. Focused tests passed `43/43`; full suite passed `346/346` with the model key disabled.

## In progress

- [Task 008 dashboard and activity](tasks/008-dashboard-activity.md): Client sidebar, job tabs, selected form, answer coverage, per-pair Apply, date-filtered history, and safe Scan/Resolve/Fill activity records are implemented locally. Pipeline activity tables were observed in the database; viewer visual review remains pending.
- [Task 007 submission gate and logging](tasks/007-submission-gate-and-outcome-log.md): Local implementation complete; `DRY_FILL=true` is default and explicit single-pair Submit uses durable records. Owner reports SQL 006 applied. No live submission or Railway action has been run.
- [Task 006 owner dashboard](tasks/006-owner-dashboard.md): Local pair sidebar, Save-as-review with manual bank corrections, current-review fill eligibility, seven fixed command dialogs, and persistent safe run history are implemented. SQL 005 is owner-reported applied; a fresh viewer query returned 48 pairs, but the current viewer process needs restart and owner visual review. Owner-reported recent batch: 17 unique URLs from 44 rows, 9 scans succeeded and mapped to 19 pairs; one selected dry-run fill reached the end without submission. Remaining scan outcomes include CAPTCHA, OTP, slow load, Easy Apply (subsequently fixed), and two opening errors with suspected IP limiting.
- [Task 002 Form Scanner](tasks/002-oracle-form-scan.md): Multi-worker queue (`60s` tenant buffer + `60s` account cooldown), stealth fingerprint alignment, Last Name vs `"Confirm Your Identity"` gate fix, 75s `"Send New Code"` retry, and transient Zoho timeout recovery implemented (`36/36` login+stealth tests, `67/67` queue/CLI tests pass). Populate `ORACLE_TEST_SURNAME_1..3` in `.env` for existing-candidate Last Name gates.
- [Task 004 manual test fill](tasks/004-manual-test-fill.md): Implemented `unresolved = 0` direct eligibility (without prior manual Save), pre-click retry unlock, block-scoped repeatable containers, `60s` tenant buffer + client cool-off, candidate `last_name` precedence over `.env`, and 3-mode fill CLI (`fill:dry-run` / single-pair `fill:submit`). Live trials hit `otp_timeout` due to Oracle `@applywizard.ai` mail suppression.
- [Task 005 Answer Resolution](tasks/005-answer-resolution-pipeline.md): Added `sql/003_create_resolved_answers.sql`, `src/resolution/resolved-answers-store.mjs`, client-grouped `src/resolution/batch-resolver.mjs` (`35`-question Tier 3 chunking), required-only Experience/Education sub-field mapping (`deterministic-mapper.mjs`), `sync:clients` 5-client/1s batching (`client-sync.mjs`), batch `resolve` CLI, and DB-first viewer editing (`serve-viewer.mjs`, `tools/form-viewer/index.html`). A [required repeatable parent gate](docs/superpowers/plans/2026-12-06-required-repeatable-parent-gate.md) is planned, pending owner approval for implementation.
- Haiku-to-Sonnet fallback ([ADR-066](docs/decisions/ADR-066-sonnet-fallback-for-unresolved-answers.md)) and [safe model diagnostics](docs/superpowers/plans/2026-12-06-llm-resolution-diagnostics.md) are implemented locally. The owner supplied `ANTHROPIC_SONNET_MODEL`; a synthetic Sonnet API call succeeded. The two recent runs both had 8/20 pairs ready and 26 unresolved; Sonnet accepted zero. New events record actual duration and rejection counts without response content. Earlier full verification had one unrelated viewer timeout.

## Next step

- **Next action:** Owner reviews the updated local viewer with `DRY_FILL=true`, then approves an exact Railway preparation stage covering dashboard access, browser runtime, durable command execution, and private captures. The Oracle `@applywizard.ai` OTP delivery blocker remains open for live dry fills. Railway CLI access is unauthenticated in this workspace.

## Open questions and blockers

- See [assumptions](docs/ASSUMPTIONS.md): daily volume, exact `jobs`/CA schemas, test-role isolation, backup/restore, scan refresh, Zoho API access control, submission proof, model spending limits.
- Critical security findings: public upstream client and CA-email APIs; unauthenticated Zoho inbox/message reads; supplied `resume_parsed`/`question_bank` anonymous grants without RLS; shared CA password permits impersonation. See [issues](docs/SECURITY_ISSUES.md). No Railway or Oracle service configuration changed; SQL 005 application is owner-reported, while Oracle-side draft creation is unverified.
- Agent pre-edit/destructive-command controls and per-action approval for Railway/Supabase MCP remain VERIFY. Playwright MCP lacks `--isolated`; the live walkthrough used temporary isolated local browser contexts. Git exists locally, but hosted CI proof is not recorded.

## Recent decisions

- [ADR-044](docs/decisions/ADR-044-one-database-and-test-schema.md); [ADR-045](docs/decisions/ADR-045-manual-phase-triggers-and-apply-queue.md); [ADR-046](docs/decisions/ADR-046-focused-tests-plus-live-oracle-review.md); [ADR-047](docs/decisions/ADR-047-owner-applied-versioned-sql.md); [ADR-058](docs/decisions/ADR-058-minimal-tooling-and-mcp-boundaries.md); [ADR-060](docs/decisions/ADR-060-oracle-login-phase-state-and-pacing.md); [ADR-062](docs/decisions/ADR-062-local-manual-test-fill.md).
- [ADR-063](docs/decisions/ADR-063-manual-correction-override.md) (manual correction precedence), [ADR-064](docs/decisions/ADR-064-aws-postgres-runtime.md) (AWS PostgreSQL local provider; Railway deferred), and [ADR-065](docs/decisions/ADR-065-env-gated-single-pair-submission.md) (env gate, single-pair approval, outcome lifecycle).
## Gotchas

- Never copy real client examples from chat into repo files; use redacted/synthetic examples.
- Update `STATE.md` at each stage end and whenever the user says `save state`.
- Answer quality is manual-only initially; the 0.70 score is not calibrated and no golden answer eval exists. Stage 8 must not claim truthfulness is automated.
- Claude Code is not used; the Claude API answer resolver remains in the confirmed Stage 3 design.
- Owner accepted shared CA password, no session/artifact expiry, and manual deletion; these are recorded risks, not proof of secure production readiness. Jurisdiction, consent scope, and employer terms remain VERIFY.
- Owner asked to mark the foundation approved and work iteratively; clarify whether this means the planning baseline or every file status. OPEN security and compliance items remain unresolved in either case.
- Run `corepack pnpm verify` and `corepack pnpm prove:enforcement` sequentially; the proof harness creates temporary failure fixtures. The generated pnpm lockfile cannot carry a DRAFT marker without breaking pnpm's parser.
