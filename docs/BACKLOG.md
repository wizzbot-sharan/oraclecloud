Status: DRAFT

# Backlog outside the first release

- Job discovery and URL ingestion beyond the existing `jobs` table.
- Application platforms beyond Oracle Recruiting Cloud.
- Automatic eligibility decisions.
- Login-required application flows and stored candidate sessions, subject to a separate security ADR.
- Other future ideas go here after scope review.

## OTP delivery & domain throttling safeguards (identified 2026-12-07)

- **Isolate scanner mailboxes off client domain:** Move `TEST_EMAIL_1..3` off `@applywizard.ai` onto separate non-client Zoho domains or secondary IMAP accounts so scan OTP volume never impacts client application domains.
- **Multi-domain client distribution:** Split client mailboxes across multiple Zoho domains (or retain `@gmail.com`/`@outlook.com` where supported) to avoid concentrating all Oracle Recruiting Cloud verification traffic on one recipient domain.
- **Per-account / per-client persistent browser profiles:** Use dedicated `persistent: true` profile directories per scanner account (`W1`–`W3`) — and strictly isolated per-`applywizz_id` private profiles if approved under `docs/SECURITY.md` — so Oracle trust cookies can bypass repeat OTP challenges cleanly without cross-client leakage.
- **Fast-fail `ORA_URL_LOCKED` & recipient-domain circuit breaker:** Intercept `POST .../recruitingCEVerificationTokens` HTTP `400 ORA_URL_LOCKED` immediately in `login-phase.mjs` (instead of waiting for resend/timeout) and pause batches for a recipient domain after consecutive `otp_timeout` failures across distinct tenants.
- **Domain-level OTP pacing:** Add per-domain OTP burst/hourly caps alongside per-tenant and per-email `60s` cooldowns in `scan-queue.mjs` and `fill-queue.mjs`.

## Deferred skills

Trigger for every skill below: **write it when the agent repeats a mistake**. Until then, use the confirmed project docs and the two Stage 7 skills.

- `project-rules` for project-specific data, security, and automation patterns; deferred by [ADR-057](decisions/ADR-057-defer-project-rules-skill.md).

- TDD and testing procedure.
- Debugging and incident investigation.
- Code review and security review.
- Git, PR, and release workflow.
- ADR writing.
- Browser automation and form-filling patterns.
- Database migrations and RLS.
- Queue and worker patterns.
- Resolver prompts and answer evals.
- Deployment and incident response.
