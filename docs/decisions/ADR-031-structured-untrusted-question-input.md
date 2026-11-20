Status: DRAFT

# ADR-031: Treat question text as untrusted input

## Context
Scanned question text originated on an external site and may contain instructions unrelated to answering the field.

## Decision
Send question text, field type, and choices to Claude as structured data. The resolver accepts only an answer for the identified field and rejects unrelated output; embedded instructions cannot change resolver rules.

## Alternatives
Place page text in trusted prompt instructions or pass full page content without separation.

## Consequences
Prompt-injection risk is reduced, not eliminated. Stage 8 should demonstrate defensive checks; Stage 4 covers data sent to Claude.
