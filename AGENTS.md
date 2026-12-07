Status: DRAFT

# Agent rules
Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

-------------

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
- For answer logic, read `docs/ANSWER_RESOLUTION.md`: matching manual corrections override that question; otherwise use current client/resume facts, then verified client question bank, then Haiku followed by Sonnet only for Haiku leftovers. Unresolved questions need review. The >0.70 AI score is a workflow cutoff, not proof of truth. Neither model may guess from absent facts.
- For client data, dashboard access, OTP, captures, or deployment, read `docs/SECURITY.md`, `docs/COMPLIANCE.md`, and `docs/SECURITY_ISSUES.md`. Never place real secrets, client records, OTPs, or raw artifacts in the repo, chat, test fixtures, or logs.
- One owner-maintained AWS PostgreSQL database serves local and future Railway. Automated tests use a restricted test schema; the developer applies reviewed SQL manually. See `docs/ENVIRONMENTS.md` and `docs/DEPLOYMENT.md`.
- `DRY_FILL=true` is the default global submission blocker; scan and dry-run fill cannot submit. `DRY_FILL=false` opens the owner-controlled gate, while dashboard Apply with confirmation approves exactly one currently reviewed pair. CLI submission still requires `--submit`. Do not retry any recorded submission attempt until developer review. Pause an affected attempt on mismatch, CAPTCHA, OTP failure, stall, or error; log safe metadata. See Tasks 007–008 and ADR-065.

## Verification and handoff

- Match the approved task's acceptance criteria and use focused tests from `docs/TESTING.md`. Live Oracle scans and fills require visual review because saved HTML cannot prove the current form.
- Read `docs/ENFORCEMENT.md` for proven local checks and controls still planned or manual. Do not claim that a prose rule or manual answer review is automated enforcement.
- Keep changes surgical and docs short. The owner reviews PRs before merge; Git initialization, hosted CI proof, and branch protection remain owner steps.
