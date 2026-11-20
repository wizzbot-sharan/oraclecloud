Status: DRAFT

# ADR-024: Design enforcement before hooks and keep a live handoff

## Context
Rules spread across planning documents can be forgotten or left as unenforced prose. Work will move between agents and chats.

## Decision
Maintain `docs/ENFORCEMENT.md` as a candidate-rule list through Stages 1–7. In Stage 8, first inventory every hard rule, assign the strongest feasible tier, verify current official hook and permission docs for each tool, then implement and demonstrate each check with a safe failure test. Install hooks on fresh clones and provide exact manual setup steps. In Stage 10, rerun enforcement tests and report prose-only gaps. Create `STATE.md` now, update it at every stage end and on `save state`; Stage 6 refines it.

## Alternatives
Write hooks opportunistically or rely on rules in `AGENTS.md` and memory alone.

## Consequences
Enforcement work has a reviewable design gate and proof of operation. Some rules, including truthfulness of generated answers and obedience to interview gates, need evals or human judgment rather than a hook.
