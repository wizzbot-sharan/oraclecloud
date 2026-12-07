Status: DRAFT

# Compliance decisions and verification gaps

This is an operational record, not a legal opinion or a claim of compliance. The owner says clients have consented to use their data and does not want a consent workflow built in this phase. The location of the business, clients, operators, and processing regions was not provided; applicable privacy laws and cross-border rules remain **VERIFY**.

| Topic | Current decision | Evidence still needed before a compliance claim |
| --- | --- | --- |
| Client authority | Rely on the upstream client's existing consent and eligibility mapping. | Consent scope, ability to withdraw, and owner of that evidence. |
| Sensitive answers | Use approved source records for applications; required fields only. | Whether any category requires explicit per-use consent or special handling in relevant jurisdictions. |
| External processing | Candidate data may reach Supabase, Railway, Zoho, Oracle, and Claude as needed. | Processing regions, vendor terms, transfer basis, and data-processing agreements where applicable. |
| Retention | Local captures on laptop, production captures in private Supabase Storage; no automatic expiry, owner deletes manually. | Retention obligations and an end-to-end deletion procedure, including backups and vendor-held copies. |
| Employer sites | Oracle applications are in scope; CAPTCHA/MFA pauses. Owner chose headless browser-property changes and human-paced server-visible actions to reduce detection. | Per-site terms, permission to automate, and restrictions on evasion or rate limits. |
| Account access | Shared CA password and indefinite sessions initially; developer email/password. | Review of impersonation and access risks before production. |

## Operating boundaries

- Do not infer permission to bypass a CAPTCHA, MFA challenge, login wall, or employer restriction from client consent alone.
- Do not claim that public upstream APIs are secured by this project. Their owners must address their own exposure; our copy must be access controlled.
- Keep `DRY_FILL=true` by default. The owner may explicitly open the local global gate with `DRY_FILL=false`; every submission still requires confirmed dashboard Apply or CLI `--submit` for one reviewed pair. An attempt and its result are recorded, but the status evidence is not proof of legal permission or an employer's acceptance of automation.
- Record a site-specific restriction as a blocker for that application and continue other work. No automatic production self-patching.

## Pre-production review

Before live submissions, the owner should identify jurisdictions and obtain qualified review of privacy duties, employer-site terms, vendor processing, access design, and indefinite retention. The recorded choices are [ADR-034](decisions/ADR-034-compliance-evidence-deferred.md), [ADR-037](decisions/ADR-037-artifact-storage-and-manual-retention.md), and [ADR-039](decisions/ADR-039-oracle-pacing-and-browser-behavior.md). Findings stay in [SECURITY_ISSUES.md](SECURITY_ISSUES.md).
