Status: DRAFT

# Builder and reviewer chats

Use one fresh builder chat per approved task and one fresh reviewer chat per PR. The repo is the handoff: `AGENTS.md` → `STATE.md` → `docs/INTERVIEW_LOG.md` → the task and linked docs. Carry only the task path, branch/worktree, and current status into a new chat. Keep client data and secrets out of prompts.

Two or three builders may work at once **after Git is initialized** when tasks are independent and each uses a separate worktree and branch. Assign overlapping files, shared interfaces, and database migrations to one builder at a time. Each builder updates its own task file; one integrator updates `STATE.md` after reviewed work is merged. Until Git exists, edit tasks sequentially. Owner approval and the foundation no-code gate still apply.

## Builder starter prompt

> You are the builder for `tasks/<task>.md` in worktree `<path>` on branch `<branch>`. Read `AGENTS.md`, `STATE.md`, `docs/INTERVIEW_LOG.md`, the task, and only its linked docs/ADRs. Confirm the task has an owner-approved change set before editing. Work only within that scope; surface a new choice and wait for approval if the scope changes. During the foundation phase, write no application code. When implementation is authorized, meet the task acceptance criteria, run focused tests and `corepack pnpm verify`, and prepare a PR with evidence and safe rollback notes. Update this task's handoff. If other builders are active, leave shared `STATE.md` to the integrator. Never merge or change live services without the owner's approval.

## Reviewer starter prompt

> You are the independent, read-only reviewer for `tasks/<task>.md` and PR/diff `<ref>`. Read `AGENTS.md`, `STATE.md`, `docs/INTERVIEW_LOG.md`, the task, relevant ADRs, and the diff. First assess the diff against acceptance criteria and project rules without the builder's explanation; then read the builder's test evidence. Check the changed workflow, client-data boundary, submission gate, queue/idempotency effects, and focused tests. Report findings with severity, file/location, evidence, and a concrete fix or missing test. State what you could not verify. Do not edit, merge, access live client records, or receive raw captures, secrets, or the builder's private reasoning. Send fixes back to the builder for an owner-approved change.
