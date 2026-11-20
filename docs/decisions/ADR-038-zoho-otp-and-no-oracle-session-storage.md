Status: DRAFT

# ADR-038: Use Zoho OTP without stored Oracle sessions

## Context
Oracle may ask for email, OTP, and a returning candidate's last name. The owner will provide a Zoho mailbox API.

## Decision
Open a fresh Oracle candidate session for scan/fill, retrieve OTP from the mapped client mailbox with bounded polling, and avoid persisted Oracle login state. Never log OTPs or mailbox tokens.

## Alternatives
Persist Oracle browser sessions or require manual OTP entry.

## Consequences
Every run may need another OTP. Mailbox scope and API limits remain OPEN until the integration is specified.
