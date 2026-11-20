Status: DRAFT

# ADR-035: Use a shared CA dashboard password initially

## Context
The CA email roster is publicly readable. The owner requested one environment-held password for all CAs and email-based sign-in.

## Decision
Use the shared password for initial CA access, with server-side mapping checks on the claimed CA email. Developer accounts use separate email/password and an internal developer role.

## Alternatives
Per-CA credentials, SSO, or email OTP.

## Consequences
Any password holder can impersonate another CA. Audit events record a claimed account, not a verified human. This is an accepted critical risk; do not describe the dashboard as strongly isolated by human identity.
