Status: DRAFT

# Security design and accepted gaps

Planning decisions only. This document does not certify the existing Supabase project or authorize a live migration. Track evidence and remediation in [SECURITY_ISSUES.md](SECURITY_ISSUES.md), and candidate controls in [ENFORCEMENT.md](ENFORCEMENT.md).

## Data and trust boundaries

- Client profile, parsed resume, answer bank, Oracle form, OTP, and page captures are sensitive. Keep real records, tokens, and artifacts out of the repo, model-facing logs, and queue payloads. Queue identifiers only.
- Sync the external client, detail, CA mapping, and CA email APIs server-side. They are outside our control; a hidden dashboard URL does not protect them. The CA email roster was observed to be publicly readable. Do not proxy it to browsers.
- Treat Oracle text and scraped controls as untrusted data. Claude receives structured required questions, field type, choices, and candidate evidence; page text never becomes instructions.
- The supplied `resume_parsed` and `question_bank` DDL grants anonymous users broad access without RLS. Verify the live configuration and restrict grants/RLS before production; existing `client_profiles` RLS policies are also unverified.

## Dashboard identity and access

- Basic email/password sign-in. CA emails and roles come from the synchronized roster; mapped client access comes from the synchronized CA-client mapping. Developer account(s) have an explicit internal role and cross-CA filters.
- **Owner-chosen initial exception:** all CAs use one shared password held in an environment variable. Any holder who knows another CA email can impersonate that CA. CA filters can protect a claimed identity's data but cannot prove which human acted. Do not label CA audit events as reliable human attribution. See [ADR-035](decisions/ADR-035-dashboard-shared-password-and-identity-risk.md).
- The owner requested sessions without an application expiry and manual account deletion in the database. Check current active account, role, and mapping on sensitive requests; record the residual risk of outstanding tokens. Developer uses email/password without MFA for now. Account deletion, password rotation, and incident handling will be specified in Stage 5.
- Do not trust a role, CA ID, or client ID supplied by the browser. Enforce mapping in the server/database access path. Audit developer cross-client reads and all answer edits/approvals with actor claim, action, client ID, CA ID, job key, time, and result.

## Oracle and Zoho sessions

- Do not persist Oracle candidate browser login state. Each scan or fill enters through the authorized email/OTP flow and handles a returning-candidate last-name prompt if shown.
- The Zoho integration will use the designated client's mailbox, with bounded polling and delays. OTPs, mailbox tokens, and message bodies must not appear in logs, screenshots, audit metadata, or queue payloads. Scope and API details remain OPEN until provided.
- Oracle runs headless. The owner chose browser-property changes intended to mimic headed browsing and human-paced server-visible actions. Keep CAPTCHA/MFA challenges as pause-and-log conditions; employer permission and terms remain VERIFY. See [COMPLIANCE.md](COMPLIANCE.md).

## Artifacts and retention

- Capture **every application page** for every fill, including later live fills. Initial dry runs get manual visual review. Captures may show PII and answers.
- Local runs keep screenshots/DOM captures in a private laptop folder outside the repo; structured records and references stay in Supabase. CAs do not have access to the local-only review view.
- The temporary manual fill experiment stores **dummy-only** test answer sets, frozen scans, downloaded dummy files, captures, and redacted reports in a private local directory outside the repo. This is an exception for browser testing, not a client-data store. Its viewer Save endpoint is loopback-only with same-origin checks and owner-only file permissions. Do not save or log the test mailbox, OTP, S3 signed URL, or source query string; download an allowed HTTPS S3 object immediately and keep only an opaque file reference. A real client record must use the reviewed Supabase path, not this test store.
- Production captures go to a private Supabase Storage bucket, with references in Postgres and access restricted by application/client scope. Do not use public bucket URLs. Exact local folder permissions, bucket policies, and signed-link behavior need implementation proof.
- The owner chose no automatic expiry; deletion is manual. This leaves indefinite-retention risk and no demonstrated complete-erasure procedure. Revisit before production and on a client deletion request. Videos/traces are not approved for default capture; their policy remains OPEN.

## Logs, secrets, and threats

- Log normal operational metadata only: client ID, CA ID, canonical job key, attempt/status, timestamps, and safe error code. Exclude names, emails, answers, resume text, OTP, bearer tokens, passwords, and raw HTML. Stage 8 proved pattern-based secret scanning; test runtime redaction with the approved application implementation.
- Keep service credentials, one shared CA password, developer credentials, Supabase connection details, Claude API key, and future Zoho tokens outside source control. Environment separation and secret rotation are Stage 5/8 work.
- Main threats: public upstream PII access; anonymous read/write of supplied Supabase tables; shared-password impersonation; stale sessions; cross-CA access; exposed captures; OTP leakage; prompt injection; mistaken live submission. The first three are already documented findings, not hypothetical controls.
- The manual answer-set runner remains dry-run only. The DB-backed runner uses `DRY_FILL=true` by default; `DRY_FILL=false` plus confirmed dashboard Apply or CLI `--submit` for one reviewed pair is required to click Submit. It persists a database attempt before the click, strips query strings from stored URLs, captures the response, and leaves uncertain outcomes for developer review without retry. Clicking Next may persist earlier Oracle draft answers; record partial progress and require review before a retry.

## Current readiness

This design permits local planning and dry-run investigation. It does **not** establish production security. See [COMPLIANCE.md](COMPLIANCE.md) for jurisdiction, consent, platform-terms, and deployment verification gaps.
