Status: DRAFT

# ADR-002: Eligibility comes from job links

## Context
A job URL can be linked to many clients, but eligibility is decided before this system processes the job.

## Decision
Treat each client linked to a job in `jobs` as eligible. Do not recalculate eligibility in the first release.

## Alternatives
Submit for every client or add an automated matching engine now.

## Consequences
Application processing can begin from the existing mapping. Bad upstream links remain an operational risk to address in later stages.
