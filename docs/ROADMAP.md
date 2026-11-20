Status: DRAFT

# Phased roadmap

Each milestone is a review gate, not permission to implement during this foundation phase. Track implementation tasks later under `tasks/` and decisions under [ADRs](decisions/). The owner can revise order after observing Oracle forms.

After Stage 10, draft a synthetic one-client, one-job, one-form task sequence with a minimal review queue. Owner review of those tasks precedes any implementation. Milestone 1 below is the later selected real-client dry run.

| Milestone | Smallest reviewable outcome | Exit evidence |
| --- | --- | --- |
| 0. Foundations | Stages 1–10 documents, agent rules, skills, tooling, and audit. | Owner review; remaining gaps listed. No application code yet. |
| 1. Selected real-client dry run | Developer manually syncs/selects one real client–posting pair, logs into Oracle, scans, resolves required answers, reviews in local dashboard, fills in dry-run mode, captures every page. | One end-to-end attempt with no final submission and clear phase/status evidence. |
| 2. Selected linked clients | Run the same posting for a small explicit set of linked clients; handle returning-client and blocked branches. | Each client has resolved/unresolved answers, fill captures or a specific blocker; no duplicate application. |
| 3. Local reliability | Repeat scans/fills across selected Oracle tenants; refine dynamic-field matching, sanitized fixtures, and interruption handling. | Reviewed question-to-field coverage and safe pause behavior across observed variants. |
| 4. Railway deployment | Deploy the same reviewed code; owner applies SQL; manually trigger phases; store production captures privately. | Dashboard/worker health, private-bucket access proof, gate-closed dry run, rollback drill. |
| 5. CA workflow | Mapped CAs see their clients, correct answers, review captures, and click Apply to approve/queue a fill; developer can do the same. | Cross-CA denial tests and developer review of CA-queued dry runs. |
| 6. Live submission decision | Owner reviews accuracy, terms/compliance gaps, security issues, and the global gate. | Explicit decision to lift gate; per-application Apply approval and duplicate guard still required. |

Throughput, exact dashboard buttons, form-map refresh, Claude spending limits, and live submission proof remain OPEN. New ideas go to [BACKLOG.md](BACKLOG.md) instead of expanding the first walking skeleton.
