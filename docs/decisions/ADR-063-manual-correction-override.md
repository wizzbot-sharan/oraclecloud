Status: DRAFT

# ADR-063: Manual correction overrides a mapped fact for that question

## Context
The existing source order places current resume/client facts before the question bank. The owner wants a dashboard correction to be reused on the next resolution, including when the previous answer came from a mapped fact.

## Decision
For the same client and matching question, a `source='manual'` bank correction overrides the mapped fact if its field type and choice remain valid. For repeated Experience/Education entries, matching also requires the same employer or school context. Other bank rows retain their existing place after current facts. An incompatible or stale choice is not reused.

## Consequences
The owner's correction persists across re-resolution. A later source-record change does not automatically replace it; the owner must edit or remove the manual bank entry when that correction becomes outdated. This is a question-specific exception to the general source order.
