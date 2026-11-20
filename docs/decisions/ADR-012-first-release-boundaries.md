Status: DRAFT

# ADR-012: First-release boundaries

## Context
Job discovery, additional platforms, and account-based login would add work beyond proving Oracle form completion.

## Decision
Exclude job discovery, non-Oracle platforms, automatic eligibility, CAPTCHA solving, and account-password login flows from the first release. Email OTP through authorized Zoho mailboxes remains in scope.

## Alternatives
Support all intake and access paths from the start.

## Consequences
The first release has a bounded surface. These excluded capabilities require later scope and security decisions.
