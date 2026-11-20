Status: DRAFT

# ADR-042: Keep operational logs free of sensitive content

## Context
Workers need diagnosis without exposing client answers, OTPs, or tokens.

## Decision
Log IDs, job key, attempt/status, times, and safe error codes only. Keep secrets in environment configuration and client content out of queue payloads and source control.

## Alternatives
Full request/response logging or unstructured browser logs.

## Consequences
Some incidents require controlled artifact review. Stage 8 must test redaction and secret checks.
