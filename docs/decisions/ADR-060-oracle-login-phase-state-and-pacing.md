Status: DRAFT

# ADR-060: End Oracle login at the first application section

## Context

Two live Oracle postings reached an email screen after Apply. In both, Next showed an OTP prompt while the URL remained `/apply/email`; successful verification led to `/apply/section/1`. Neither showed the returning-candidate last-name branch. The owner wants one login flow for scan and fill.

## Decision

`login_phase` opens the posting, clicks the visible Apply button, enters the scanner or mapped client email, ticks the terms/privacy consent checkbox (using accessible checkbox roles and label fallbacks to handle visually hidden inputs), and clicks Next. It never interacts with hidden or honeypot fields. After Next, it detects the visible state, using the URL as supporting evidence: first application section, OTP prompt, known returning-candidate last-name prompt, or an unknown/challenge state. A direct transition to the first section needs no OTP. For OTP, poll only the mapped mailbox for a new matching message, enter the six-digit code, click Verify, and detect the state again. Do not select mail by subject alone or call the all-users endpoint during an attempt. Do not resend automatically on the first timeout.

Login succeeds when the URL ends in `/apply/section/1`. It then hands the current page to `scan_phase` or `fill_phase`; it does not advance or submit the form. A future route variant needs review before it is treated as success.

Wait for controls to be visible and enabled, type email at roughly 80–120 ms per character, leave 400–600 ms between sequential visible DOM actions, and wait up to 5 seconds for button/link hydration before interacting. Limits are 10 seconds per control, 10 seconds per page transition, and mailbox polling every 10 seconds for up to 3 minutes. Local processing has no artificial delay.

OTP mail matching allows an explicit sender domain, dynamically extracts the tenant hostname from the job URL, accepts Oracle Cloud relay domains (`*.ocs.oraclecloud.com`), or falls back to verification subject keywords when sender domain is omitted.

If a required action fails or the state is unknown, take a screenshot with email, OTP, and other displayed personal data masked; record only safe URL/status/error metadata; pause that attempt; close its ephemeral browser context; and continue other eligible work. If a safe screenshot cannot be made, keep the safe metadata without an image. CAPTCHA and MFA challenges pause the attempt. OTPs, message bodies, and browser login state are never persisted.

## Alternatives and consequences

URL-only detection is insufficient during auth because the OTP prompt can appear at the same URL as the email screen; `/apply/section/1` confirms arrival at the first section. Fixed multi-second sleeps after every action are slower and still do not prove that the expected state appeared. This flow uses visible-state checks plus bounded waits and 400–600 ms pacing gaps. The first section may differ by employer or candidate history, so scan and fill still inspect and compare live fields after login. The unauthenticated Zoho reader access observed during the walkthrough is tracked in [SEC-019](../SECURITY_ISSUES.md); live integration needs mailbox-scoped access control.
