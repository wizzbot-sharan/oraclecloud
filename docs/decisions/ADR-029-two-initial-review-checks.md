Status: DRAFT

# ADR-029: Review answers before filling and captures afterward

## Context
Answer correctness and correct placement into Oracle fields are different failure modes.

## Decision
In initial runs, the owner or mapped CA reviews all resolved/unresolved required answers and approves the answer set before filling. After dry-run filling, review each page capture before considering the run verified.

## Alternatives
Review only after fill or allow automatic filling from resolution state alone.

## Consequences
Initial throughput is limited by human review. Stage 5 sequences developer-only review first, with mapped CA review later; the Apply click is the per-application approval under [ADR-045](ADR-045-manual-phase-triggers-and-apply-queue.md). Later automatic runs need a separate quality decision; final submission remains behind the global gate.
