Status: DRAFT

# ADR-039: Use headless Oracle browsing with human-paced visible actions

## Context
The owner explicitly wants measures intended to reduce bot detection.

## Decision
Plan headless browsing with browser-property changes that mimic headed use and human-paced actions that send server-visible requests. Local computation can run at normal speed. Pause at CAPTCHA or MFA challenges.

## Alternatives
Unmodified headless browsing or fully manual applications.

## Consequences
Site terms and permission for these techniques are VERIFY. Exact techniques and reliability need testing; this ADR does not authorize CAPTCHA bypass.
