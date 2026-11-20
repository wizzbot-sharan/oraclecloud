---
Status: DRAFT
name: plan-before-code
description: Use before coding, configuration, schema, or other repository changes to prepare an exact owner-approved change set and its verification plan.
---

# Plan before code

1. Read the active task and relevant project docs. State the desired observable result, assumptions, and any unresolved decision. Keep the plan no larger than the requested task.
2. Present viable choices with trade-offs and recommend one. Name the exact files, data, commands, and external effects proposed; list acceptance criteria, focused checks, and a pause or rollback path.
3. For browser or data work, name the test schema or selected real client–posting scope, the global submission-gate state, and the external actions the plan can cause. Keep credentials and client content out of the plan.
4. Wait for the owner's approval of that named change set. Record the date and approved scope in the task file, and link it from a later PR. Do not treat approval of one plan as approval for adjacent work.
5. Execute and verify only the approved scope. If a new choice, schema change, production action, or wider scope appears, stop dependent edits, show options and a recommendation, and request new approval; read-only investigation may continue.
6. Report what changed, checks and results, blockers, and the next action; follow `skills/session-handoff/SKILL.md` when ending or transferring work.
