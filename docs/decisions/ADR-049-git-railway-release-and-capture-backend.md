Status: DRAFT

# ADR-049: Deploy the same Git code to Railway

## Context
The owner wants to build confidence through local runs, then use Git-linked Railway deployment.

## Decision
Deploy reviewed `main` to Railway. Deployment alone starts no processing; developer triggers early phases, while later Apply clicks queue fills. Use the same code with local laptop capture storage and private production Supabase Storage configuration.

## Alternatives
Separate local/production code branches or deploy-triggered bulk processing.

## Consequences
Runtime variables, bucket access, worker health, and rollback must be verified. The single database remains shared across local and Railway.
