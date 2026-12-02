New chat? Read this file, then docs/INTERVIEW_LOG.md, then resume the current stage. Do not re-ask confirmed decisions.
Status: DRAFT

# Project state

- **Phase/current stage:** Milestone 1 (Selected real-client dry run). Single-URL scanning, 4-tier Answer Resolution, and end-to-end dry-run fill (`job_413` `s1`–`s4` -> `submit_visible`; `job_415` `s1` -> `submit_visible`) verified locally.
- **Date:** 2026-12-02 (Asia/Kolkata).

## Done

- Stage 1 product/scope confirmed: [PRD](docs/PRD.md), ADR-001–012.
- Stage 2 architecture/data confirmed: [architecture](docs/ARCHITECTURE.md), [data model](docs/DATA_MODEL.md), ADR-013–023.
- Stage 3 answer resolution confirmed: [answer policy](docs/ANSWER_RESOLUTION.md), ADR-025–033.
- Stage 4 security/compliance confirmed: [security](docs/SECURITY.md), [compliance](docs/COMPLIANCE.md), ADR-034–042.
- Stage 5 workflow confirmed: [workflow](docs/WORKFLOW.md), [testing](docs/TESTING.md), [environments](docs/ENVIRONMENTS.md), [deployment](docs/DEPLOYMENT.md), [runbook](docs/RUNBOOK.md), [roadmap](docs/ROADMAP.md), ADR-043–052.
- Plan amendment recorded: [ADR-024](docs/decisions/ADR-024-enforcement-design-and-state-handoff.md), [enforcement candidates](docs/ENFORCEMENT.md), [interview log](docs/INTERVIEW_LOG.md).
- Compressed plan amendment recorded: [ADR-053](docs/decisions/ADR-053-compress-foundation-stages-for-walking-skeleton.md); deferred skills in [backlog](docs/BACKLOG.md).
- Stage 6 agent protocol confirmed: [AGENTS.md](AGENTS.md), [task template](tasks/_TEMPLATE.md), [PR template](.github/PULL_REQUEST_TEMPLATE.md), [ADR-054](docs/decisions/ADR-054-agent-approval-and-session-protocol.md). `CLAUDE.md` was removed at the owner's request.
- Stage 7 written: [session-handoff](skills/session-handoff/SKILL.md), [plan-before-code](skills/plan-before-code/SKILL.md), ADR-055/056. `project-rules` deferred: [ADR-057](docs/decisions/ADR-057-defer-project-rules-skill.md).
- Stage 8 local tooling and enforcement written: [tooling](docs/TOOLING.md), [enforcement](docs/ENFORCEMENT.md), [ADR-058](docs/decisions/ADR-058-minimal-tooling-and-mcp-boundaries.md). `corepack pnpm verify` passed; 10 negative proofs passed; frozen install passed.
- Stage 9 builder/reviewer prompts written: [roles](docs/AGENT_ROLES.md), [ADR-059](docs/decisions/ADR-059-parallel-chats-and-review-ownership.md). Parallel builders use separate worktrees after Git setup; the integrator owns shared state.
- Stage 10 consistency audit written: [foundation audit](docs/FOUNDATION_AUDIT.md). Stale pointers corrected; five remaining gaps recorded. No application code.
- Deep interactive exploration completed across Carrier and American Express: proved active conditional branching (up to 9 revealed fields on "Yes"), ODA work summary dialogs on repeatables, and visibility-scoping traversal.
- [Security issue register](docs/SECURITY_ISSUES.md) tracks findings; all project documents remain DRAFT, not APPROVED.

## In progress

- [Task 002 Form Scanner](tasks/002-oracle-form-scan.md): Single-URL scanning functionally complete for Milestone 1 (`job_413` & `job_12` rescans capture `options[]`, `multiple: true`, `datepicker` `parts`; `test/oracle-scan-phase.test.ts` 16/16 passing). Login flow (`src/oracle/login-phase.mjs`) updated for `/easy-apply/` URLs, custom email labels (`findEmailField` skipping `#honey-pot-1`), chevron `Next`, `"Decline"` cookie dialogs, and `easy_apply` -> `clickManualApply` redirect to `/section/1` (`17/17` tests).
- [Task 004 manual test fill](tasks/004-manual-test-fill.md): Human-paced filling, `--deny-permission-prompts`, `"Verify it's you"` OTP detection (`login-phase.mjs`), async `Uploading...` wait, DOM-verified prefill equivalence (`isControlPrefilledEquivalent` + `prefilledKeys`), ancestor-aware `centerInViewport` + `5s` `boundingBox` guard, Oracle `role="grid"` / `.cx-select__list-item` combobox support + `clickComboOption` DOM fallback, `State → City → County → Postal Code` cascade order, per-question combobox query cases (`buildComboQueries` + `US_STATE_MAP`), `openRepeaterForEntry` + `safeWriteError` repeatable wrapping, and `[data-profile-item-tile="true"]` Experience-by-employer / Education-by-degree tile deduplication implemented. Live `TEST_EMAIL` dry-run on `job_413` reached `submit_visible`; live `job_415` (`fa-evmr-saasfaprod1|42147`) dry-run reached `submit_visible` (`59` filled, `48` prefilled, `17` skipped, `1` unmapped live, `error: null`).
- [Task 005 Answer Resolution](tasks/005-answer-resolution-pipeline.md): Resolver Upgrade + `>=500`-option searchable comboboxes + onboarding-first names + `field-rules.mjs` + `parse:resumes` (`src/clients/resume-parser.mjs`, `scripts/parse-resumes.mjs`) + reverse 5/6-digit postal code extraction (`client-aggregator.mjs`) + Education `08` (August) end month, Master's `-2y` / Bachelor's `-4y` start date derivation, and required repeatable `unresolvedQuestions` surfacing (`deterministic-mapper.mjs`) implemented. Verified `corepack pnpm verify` (`21/21` files, `195/195` tests) and live `job_415` `resolve` -> `fill:dry-run` (`submit_visible`).

## Next step

- Verify remaining Milestone 1 postings (`job_414`, `job_416`) or obtain owner approval to begin Milestone 2.

## Open questions and blockers

- See [assumptions](docs/ASSUMPTIONS.md): daily volume, exact `jobs`/CA schemas, test-role isolation, backup/restore, scan refresh, Zoho API access control, submission proof, model spending limits.
- Critical security findings: public upstream client and CA-email APIs; unauthenticated Zoho inbox/message reads; supplied `resume_parsed`/`question_bank` anonymous grants without RLS; shared CA password permits impersonation. See [issues](docs/SECURITY_ISSUES.md). No live service configuration or database changed; Oracle-side draft creation is unverified.
- Agent pre-edit/destructive-command controls and per-action approval for Railway/Supabase MCP remain VERIFY. Playwright MCP lacks `--isolated`; the live walkthrough used temporary isolated local browser contexts. Git exists locally, but hosted CI proof is not recorded.

## Recent decisions

- [ADR-044](docs/decisions/ADR-044-one-database-and-test-schema.md); [ADR-045](docs/decisions/ADR-045-manual-phase-triggers-and-apply-queue.md); [ADR-046](docs/decisions/ADR-046-focused-tests-plus-live-oracle-review.md); [ADR-047](docs/decisions/ADR-047-owner-applied-versioned-sql.md); [ADR-058](docs/decisions/ADR-058-minimal-tooling-and-mcp-boundaries.md); [ADR-060](docs/decisions/ADR-060-oracle-login-phase-state-and-pacing.md); [ADR-062](docs/decisions/ADR-062-local-manual-test-fill.md).

## Gotchas

- Never copy real client examples from chat into repo files; use redacted/synthetic examples.
- Login task 001 is the first authorized application implementation. Further tasks remain stage-gated; confirm scope before new files.
- The `STATE.md` first line is the requested new-chat pointer; its DRAFT marker is on line 2. Stage 6 refines this file.
- Update `STATE.md` at each stage end and whenever the user says `save state`.
- Answer quality is manual-only initially; the 0.80 score is not calibrated and no golden answer eval exists. Stage 8 must not claim truthfulness is automated.
- Claude Code is not used; the Claude API answer resolver remains in the confirmed Stage 3 design.
- Owner accepted shared CA password, no session/artifact expiry, and manual deletion; these are recorded risks, not proof of secure production readiness. Jurisdiction, consent scope, and employer terms remain VERIFY.
- `AGENTS.md` now requires owner approval for a named change set before edits or new decisions. Read-only inspection can proceed; new scope needs another approval.
- Owner asked to mark the foundation approved and work iteratively; clarify whether this means the planning baseline or every file status. OPEN security and compliance items remain unresolved in either case.
- With parallel chats, each builder updates its own task handoff; the integrator updates `STATE.md` after reviewed merges.
- Run `corepack pnpm verify` and `corepack pnpm prove:enforcement` sequentially; the proof harness creates temporary failure fixtures. The generated pnpm lockfile cannot carry a DRAFT marker without breaking pnpm's parser.
