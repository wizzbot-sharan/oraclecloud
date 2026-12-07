Status: DRAFT

# ADR-066: Sonnet fallback for unresolved answers

Date: 2026-12-06

## Decision

For an eligible client and scanned Oracle posting, use current client/resume facts and the same-client question bank first. Send remaining required questions to Haiku. Send only Haiku's unresolved questions to Sonnet when `ANTHROPIC_SONNET_MODEL` is configured. Store accepted answers from either model in the client-specific question bank with `source='ai'`, without a separate Sonnet review step. Preserve the existing dashboard Apply confirmation and global dry-run gate.

Both model outputs require a supported answer, compatible field value and available choice, and confidence strictly above 0.70. Missing facts never justify a guessed answer. Questions still unresolved after Sonnet go to the dashboard. Manual bank corrections retain precedence.

## Reason

The owner reports roughly one to four Haiku leftovers per client–posting pair and wants a stronger second pass before dashboard view, while avoiding extra review work. Calling Sonnet only on leftovers limits added model use.

## Consequences

Sonnet can improve coverage but cannot create missing candidate facts. Self-reported confidence and nonempty evidence text do not prove an answer is true. The existing answer-quality review remains a manual control; no golden answer eval is available in this phase.
