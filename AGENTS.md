Status: DRAFT

# Agent rules

## Four principles

- **Think Before Coding:** State assumptions explicitly, surface trade-offs, and ask clarifying questions rather than guessing silently.
- **Simplicity First:** Write the minimum code needed to solve the problem without speculative abstractions, extra features, or unrequested configurability.
- **Surgical Changes:** Touch only code relevant to the task, match existing style, avoid drive-by edits to unrelated code, and clean up only orphaned code your changes create.
- **Goal-Driven Execution:** Turn vague requests into verifiable success criteria and loop until checks or tests pass.

## Start and finish every session

1. Read this file, `STATE.md`, and `docs/INTERVIEW_LOG.md`; then read only documents relevant to the task. Never re-ask a confirmed decision.
2. At the end, report changes, checks and results, blockers, and one concrete next action. Include `STATE.md` and task-status updates in the approved change set; update them at stage end or when the owner says `save state`.
3. For a chat start, end, or transfer, follow `skills/session-handoff/SKILL.md` to make the repo handoff complete.

## Decision and change authority

- Read-only inspection and diagnosis may proceed within the requested task.
- Before changing files or making a new project decision, present the viable choices, recommend the best one with a reason, identify the exact change set and checks, and wait for the owner's approval. Approval covers only that stated change set. Raise a new choice before extending scope.
- Before coding, configuration, or schema changes, follow `skills/plan-before-code/SKILL.md` to prepare and record the approved plan.
- Follow the current stage gate in `STATE.md`: summarize a stage and get confirmation before writing its files; ask before moving to the next stage. Mark authored files `Status: DRAFT` at the start in a syntax-valid place: `STATE.md` keeps its required pointer first, skills keep YAML frontmatter first, and machine configs use comments or metadata. The generated pnpm lockfile retains pnpm's required format. Only the owner marks APPROVED.
- During this foundation phase, write no application code. After Stage 10 and walking-skeleton tasks, stop for owner review before implementation.
- Put unrelated ideas in `docs/BACKLOG.md`. Write an ADR for a confirmed architectural or policy decision; unresolved items go to `docs/ASSUMPTIONS.md` as OPEN or VERIFY.

## Project boundaries

- Oracle Recruiting Cloud only. Existing `jobs` links determine eligible client–posting pairs. See `docs/PRD.md` when changing scope or acceptance; see `docs/ARCHITECTURE.md` and `docs/DATA_MODEL.md` when changing components, forms, queues, or records.
- For answer logic, read `docs/ANSWER_RESOLUTION.md`: current client/resume facts, then verified client question bank, then Claude; unresolved questions need review. The >0.80 AI score is a workflow cutoff, not proof of truth.
- For client data, dashboard access, OTP, captures, or deployment, read `docs/SECURITY.md`, `docs/COMPLIANCE.md`, and `docs/SECURITY_ISSUES.md`. Never place real secrets, client records, OTPs, or raw artifacts in the repo, chat, test fixtures, or logs.
- One owner-maintained Supabase database serves local and Railway. Automated tests use a restricted test schema; selected real-data dry runs remain under the global submission blocker. The developer applies reviewed SQL manually. See `docs/ENVIRONMENTS.md` and `docs/DEPLOYMENT.md`.
- A CA or developer Apply click approves and queues one mapped application after answer review. Submission additionally requires the owner-controlled global gate. Scan and dry-run fill cannot submit. Pause an affected attempt on mismatch, CAPTCHA, OTP failure, stall, or error; log safe metadata and require developer review before retry.

## Verification and handoff

- Match the approved task's acceptance criteria and use focused tests from `docs/TESTING.md`. Live Oracle scans and fills require visual review because saved HTML cannot prove the current form.
- Read `docs/ENFORCEMENT.md` for proven local checks and controls still planned or manual. Do not claim that a prose rule or manual answer review is automated enforcement.
- Keep changes surgical and docs short. The owner reviews PRs before merge; Git initialization, hosted CI proof, and branch protection remain owner steps.
