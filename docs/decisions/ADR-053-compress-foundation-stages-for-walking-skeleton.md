Status: DRAFT

# ADR-053: Compress remaining foundation stages

## Context
Stages 1–5 are confirmed and documented. The owner wants to reach a reviewable walking skeleton quickly without losing essential agent rules or safety checks.

## Decision
Keep Stages 6–10 in order, with owner confirmation between stages. Stage 6 asks only about proactivity, coding sign-off, and session handoff, then writes the minimum agent files. Stage 7 writes only session-handoff, plan-before-code, and project-rules skills; other skills go to the backlog until an agent repeats a mistake. Stage 8 builds the minimal repo/tooling and demonstrates that each hook/check fires, with an enforcement table and at most four proposed MCPs. Stage 9 writes builder/reviewer starter prompts only. Stage 10 checks contradictions and lists the top five gaps. After a separate handoff, write small synthetic walking-skeleton tasks with acceptance criteria and test plans, then update state and stop before application implementation.

## Alternatives
Complete the original broad skills, tools, roles, and audit scope before task breakdown.

## Consequences
The foundation is smaller and faster to review. Deferred procedures are explicit in the backlog. Stage 8's enforcement design and proof tests remain required; the earlier full Stage 10 enforcement rerun is replaced by the light audit. No application code is authorized in this phase.
