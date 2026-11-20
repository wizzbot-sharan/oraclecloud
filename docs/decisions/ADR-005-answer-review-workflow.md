Status: DRAFT

# ADR-005: Resolve answers per client and question

## Context
Each linked client needs different answers to the same scanned form, and the available data includes approved sensitive answers.

## Decision
Map each client–job–question to an answer using approved client data, parsed resume data, prior approved answers, and Claude where needed. Show resolved and unresolved answers; pause on unresolved or conflicting facts.

## Alternatives
Use generic answers, ask a human every question, or let Claude invent missing facts.

## Consequences
The dashboard needs answer source and review status. Provenance, freshness, confidence, and learning rules are decided in Stage 3.
