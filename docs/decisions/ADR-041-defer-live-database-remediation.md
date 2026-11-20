Status: DRAFT

# ADR-041: Record live database exposures for later remediation

## Context
Supplied DDL gives `anon` broad `resume_parsed` and `question_bank` privileges without RLS. Other policies are unknown. The owner wants automation accuracy work first.

## Decision
Do not change live tables in this planning phase. Keep the issues open; design least-privilege grants, RLS, and negative access tests before production.

## Alternatives
Change live privileges immediately or ignore the supplied DDL.

## Consequences
Potential live exposure continues until verified and remediated. The project cannot claim secure production readiness.
