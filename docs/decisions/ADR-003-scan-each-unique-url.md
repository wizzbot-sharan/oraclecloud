Status: DRAFT

# ADR-003: Scan each unique job URL

## Context
Multiple clients may apply to one posting, while discovering the form once is cheaper than repeating it for every client.

## Decision
Scan each unique URL with a dedicated authorized Zoho test identity, stopping before submission. Save the observed DOM and questions as a versioned form map.

## Alternatives
Scan separately for every client or manually map each posting.

## Consequences
The scan can be reused. A test identity may expose a different candidate path or leave an external draft; these require validation and controls.
