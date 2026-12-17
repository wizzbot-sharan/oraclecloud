Status: DRAFT

# Engineering workflow

Active development runs on short feature branches promoted through `dev` to `main`. See [roadmap](ROADMAP.md), [testing](TESTING.md), and [deployment](DEPLOYMENT.md).

## Changes and review

1. Create a short `feat/<name>` or `chore/<name>` branch from `dev` (or `main` when hotfixing) for one scoped change. Keep commits focused and describe the observable behavior or decision.
2. Run `corepack pnpm verify` plus the applicable isolated browser or selected live dry-run check from [TESTING.md](TESTING.md).
3. Merge verified feature work into `dev` and push `origin/dev` so GitHub Actions runs on every integrated feature.
4. Open a pull request from `dev` to `main` with purpose, affected workflow phase, schema or secret changes, evidence, and rollback notes. Link any changed ADR. The owner reviews before merge.
5. A reviewer checks the requested behavior, client-data boundaries, dry-run gate, queue/idempotency effects, and tests. A new decision gets an ADR; an unrelated idea goes to [BACKLOG.md](BACKLOG.md).
6. Merge to `main` only after CI passes and the owner approves. Git and GitHub CI are configured; hosted branch protection rulesets remain an owner step.

## Definition of done for a behavior change

- The changed phase has a clear expected result and safe failure state; identifiers, status, and error history are recorded without sensitive log content.
- Tests cover the relevant contract and blocked-submit behavior. Saved HTML fixtures are sanitized. A changed Oracle interaction also gets a selected live dry-run review before it is trusted.
- The form map and live form are compared by question meaning, control type, and choices; a material mismatch pauses the affected attempt.
- Database changes are versioned SQL and reviewed by the owner before manual application. Update [architecture](ARCHITECTURE.md), [data model](DATA_MODEL.md), ADRs, and runbook where behavior changed.
- The owner can see what was tested, what remains OPEN, and how to pause or revert the release.

## Decision and implementation boundaries

Initial work prioritizes the developer dashboard and local login → scan → resolve → review → dry-run fill path. CA views follow later. Production never patches its own code. Locally, `DRY_FILL=true` is the default global blocker; `DRY_FILL=false` opens it, while confirmed dashboard Apply is per-application approval after review. See [ADR-045](decisions/ADR-045-manual-phase-triggers-and-apply-queue.md) and [ADR-065](decisions/ADR-065-env-gated-single-pair-submission.md).
