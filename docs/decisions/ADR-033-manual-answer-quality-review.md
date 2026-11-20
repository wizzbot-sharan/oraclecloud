Status: DRAFT

# ADR-033: Use manual answer-quality review initially

## Context
The owner and CAs plan to inspect answer resolution in the dashboard before filling.

## Decision
Do not build the originally proposed golden answer test set in this phase. Use owner/CA dashboard review for initial answer-quality evaluation and page-capture review for placement.

## Alternatives
Build an automated labeled answer set and regression eval before dry runs.

## Consequences
Accuracy and regression rates are not measured automatically. Reconsider an eval before automatic runs; browser safety and network-mocked submission tests remain separate work.
