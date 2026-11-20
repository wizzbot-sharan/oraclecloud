Status: DRAFT

# ADR-007: Use authorized Zoho mailboxes for OTP

## Context
Oracle may request email verification before or after entering a form. Client application mailboxes are available through authorized Zoho access.

## Decision
Use the mapped client's authorized Zoho mailbox to complete an OTP challenge when possible. Pause and log inaccessible OTP; continue other clients.

## Alternatives
Always require manual OTP entry or store reusable candidate sessions.

## Consequences
Mailbox permissions and client isolation become security requirements for Stage 4. No secret or OTP is stored in repo files.
