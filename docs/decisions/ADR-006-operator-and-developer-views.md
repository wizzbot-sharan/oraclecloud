Status: DRAFT

# ADR-006: Operator and developer views

## Context
Operators work with assigned clients, while the development team needs cross-operator diagnostics.

## Decision
Give each operator a dashboard limited to mapped clients. Give developer access filters across operators and clients, including resolved and unresolved answers and a form preview.

## Alternatives
One shared dashboard or separate installations per operator.

## Consequences
Broad developer access needs explicit role controls and auditing in Stage 4. The preview must not be treated as the live form.
