New chat? Read this file, then docs/INTERVIEW_LOG.md, then resume the current stage. Do not re-ask confirmed decisions.
Status: DRAFT

# Project state

- **Phase/current stage:** Stages 1–10 drafted; Oracle login task 001 implemented with batch CSV runner, pacing gaps, and dynamic OTP polling (20 unit tests passed). Planning-baseline approval wording remains open.
- **Date:** 2026-11-20 (Asia/Kolkata).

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
- Stage 8 local tooling and enforcement written: [tooling](docs/TOOLING.md), [enforcement](docs/ENFORCEMENT.md), [ADR-058](docs/decisions/ADR-058-minimal-tooling-and-mcp-boundaries.md). `corepack pnpm verify` passed (9 tests); `corepack pnpm prove:enforcement` passed 10 negative proofs; frozen install passed.
- Stage 9 builder/reviewer prompts written: [roles](docs/AGENT_ROLES.md), [ADR-059](docs/decisions/ADR-059-parallel-chats-and-review-ownership.md). Parallel builders use separate worktrees after Git setup; the integrator owns shared state.
- Stage 10 consistency audit written: [foundation audit](docs/FOUNDATION_AUDIT.md). Stale pointers corrected; five remaining gaps recorded. No application code.
- Two live Oracle postings were inspected through OTP to the first application section. The owner confirmed the shared [login-phase decision](docs/decisions/ADR-060-oracle-login-phase-state-and-pacing.md), including a 10-second page-transition limit; no application was submitted.
- [Security issue register](docs/SECURITY_ISSUES.md) tracks findings; all project documents remain DRAFT, not APPROVED.

## In progress

- [Login task](tasks/001-oracle-login-smoke.md) has a reusable function and sequential runner supporting CSV input (`--csv`, `--limit`), auto-loading `TEST_EMAIL` from `.env`, accessible consent handling, pacing gaps, and dynamic host/relay OTP matching. Four selected live logins reached `/apply/section/1` without submission. `corepack pnpm verify` passed with 20 unit tests.

## Next step

- Review [login task 001](tasks/001-oracle-login-smoke.md) results and batch runner, then approve a selected first-form scan task before further application work.

## Open questions and blockers

- See [assumptions](docs/ASSUMPTIONS.md): daily volume, exact `jobs`/CA schemas, test-role isolation, backup/restore, scan refresh, Zoho API access control, submission proof, model spending limits.
- Critical security findings: public upstream client and CA-email APIs; unauthenticated Zoho inbox/message reads; supplied `resume_parsed`/`question_bank` anonymous grants without RLS; shared CA password permits impersonation. See [issues](docs/SECURITY_ISSUES.md). No live service configuration or database changed; Oracle-side draft creation is unverified.
- Agent pre-edit/destructive-command controls and per-action approval for Railway/Supabase MCP remain VERIFY. Playwright MCP lacks `--isolated`; the live walkthrough used temporary isolated local browser contexts. The project has no Git repository yet, so GitHub CI has not run.

## Recent decisions

- [One database and test schema](docs/decisions/ADR-044-one-database-and-test-schema.md); [manual triggers and Apply queue](docs/decisions/ADR-045-manual-phase-triggers-and-apply-queue.md); [focused tests](docs/decisions/ADR-046-focused-tests-plus-live-oracle-review.md); [owner-applied SQL](docs/decisions/ADR-047-owner-applied-versioned-sql.md).
- [Minimal tooling and MCP boundaries](docs/decisions/ADR-058-minimal-tooling-and-mcp-boundaries.md).
- [Oracle login-phase state and pacing](docs/decisions/ADR-060-oracle-login-phase-state-and-pacing.md).

## Gotchas

- Never copy real client examples from chat into repo files; use redacted/synthetic examples.
- Login task 001 is the first authorized application implementation. Further tasks remain stage-gated; confirm scope before new files.
- The `STATE.md` first line is the requested new-chat pointer; its DRAFT marker is on line 2. Stage 6 refines this file.
- Update `STATE.md` at each stage end and whenever the user says `save state`.
- Answer quality is manual-only initially; the 0.80 score is not calibrated and no golden answer eval exists. Stage 8 must not claim truthfulness is automated.
- Claude Code is not used; the Claude API answer resolver remains in the confirmed Stage 3 design.
- Owner accepted shared CA password, no session/artifact expiry, and manual deletion; these are recorded risks, not proof of secure production readiness. Jurisdiction, consent scope, and employer terms remain VERIFY.
- Stage 6 replaced the minimal `AGENTS.md`. There is still no Git repository; Stage 8 configured local checks and a CI workflow, but hosted proof awaits owner Git/GitHub setup. One Supabase database serves local and Railway; there is no staging project.
- `AGENTS.md` now requires owner approval for a named change set before edits or new decisions. Read-only inspection can proceed; new scope needs another approval.
- Owner asked to mark the foundation approved and work iteratively; clarify whether this means the planning baseline or every file status. OPEN security and compliance items remain unresolved in either case.
- With parallel chats, each builder updates its own task handoff; the integrator updates `STATE.md` after reviewed merges. Until Git exists, edit tasks sequentially.
- Run `corepack pnpm verify` and `corepack pnpm prove:enforcement` sequentially; the proof harness creates temporary failure fixtures. The generated pnpm lockfile cannot carry a DRAFT marker without breaking pnpm's parser.
