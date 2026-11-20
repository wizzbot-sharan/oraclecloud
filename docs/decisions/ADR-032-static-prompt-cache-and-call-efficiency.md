Status: DRAFT

# ADR-032: Cache stable prompt content and batch calls

## Context
Candidate details and questions vary, while resolver instructions remain stable.

## Decision
Cache the stable system-prompt prefix where supported. Send dynamic candidate data and question batches separately. Track call count, token use, and cost; avoid unnecessary repeated calls. Exact limits remain open.

## Alternatives
Send every question separately or assume all prompt content can be cached across candidates.

## Consequences
Batching can reduce repeat context. Actual cache effectiveness and current API limits must be verified at implementation time.
