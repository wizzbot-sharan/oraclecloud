Status: DRAFT

# Data model — logical design

This describes relationships and constraints, not a complete DDL inventory. Existing table names come from supplied DDL; proposed names may change after the actual `jobs` and CA mapping schemas are inspected. The owner reports that the AWS PostgreSQL database retains the existing application schema. Never copy real client rows into this repo.

## Existing sources

| Source | Key and contents | Role |
| --- | --- | --- |
| `clients_additional_info` | `id` UUID; unique `applywizz_id` and `company_email`; client contact and work preferences; `raw_payload` | Upserted `client` object from the detail API. |
| `client_profiles` | `id` FK to `clients_additional_info.id`; profile facts, resume references, `raw_payload` | Upserted `additional_information` object. |
| `resume_parsed` | `applywizz_id` PK; resume identity, work, education, skills, `raw_resume_text` | Daily updated source that wins overlapping field conflicts. |
| `jobs` | Supplied columns: `company_name`, `job_url`, `score`, `client_name`, `applywizz_id` | Source rows linking eligible clients to Oracle URLs. Exact DDL and ownership OPEN. |
| CA–client mapping | Upserted from mapping API | Determines operator access. Exact table and key OPEN. |
| `question_bank` | UUID PK; `applywizz_id`, `question_label`, `field_type`, `value`, `source`, `confidence`; unique non-null `(applywizz_id, question_label)` | Existing client-specific answers, verified under the owner's process. No reviewer or approval timestamp in supplied DDL. |

The observed detail API response contains `client` and `additional_information`; active-client API returns IDs. Normalize source aliases such as `careerassociateid` to `career_associate_id`, and `created_at`/`update_at` to source timestamps. Validate nullable values and placeholders. Parse `exclude_companies` into `text[]` while retaining its raw source. Resume locations may be object paths or URLs. The sync records source time, local import time, outcome, and errors per client; it does not silently coerce invalid data into an answer.

## Proposed workflow records

| Record | Key relationships and minimum fields |
| --- | --- |
| `job_postings` | Canonical key `(tenant_host, requisition_id)`; company, source URL examples, scan status. Tenant host includes employer-specific host; requisition ID alone is not unique. |
| `job_client_links` | One `(posting_id, applywizz_id)` link from `jobs`; retain source score and source-row reference where available. |
| `form_scans` | `(posting_id, version)`; scanner identity reference, observed time, verification status, DOM artifact reference, fingerprint, reviewer and review time. Do not store OTP or browser session state. |
| `form_pages` | `(scan_id, page_order)`; title/step and capture reference. |
| `form_questions` | `(scan_id, stable_question_key)`; page, text, control type, choices, required flag, locator hints, conditional context and verification status. A question key is internal to a scan version, not a permanent Oracle ID. |
| `answer_mappings` | `(application_id, question_key, scan_version)`; value, source tag, source reference, confidence, resolution state, answer-set approval and reviewer. See `ANSWER_RESOLUTION.md`. |
| `resolved_answers` dashboard review fields | `reviewed_at`, `reviewed_scan_digest`, `reviewed_answers_digest`; review remains attached to the existing client–posting answers. A changed scan or answer set invalidates current review. |
| `dashboard_runs` | UUID run ID, fixed command name, JSON scope, run status, target count, timestamps, safe error code. A partial unique index allows one row with `status='running'`. |
| `dashboard_run_items` | Per-target result linked to a dashboard run; job/client identifiers, safe target reference, status, safe error code, capture reference, finish time. Run deletion cascades to its items. |
| `applications` | Unique `(posting_id, applywizz_id)`; current state, selected scan version, dry-run gate, approval and submission status. |
| `application_attempts` | `(application_id, attempt_no)`; phase, start/end, result, blocker code, form version, artifact references. Retry does not create another `applications` row. |
| `artifacts` | Owner posting/application/attempt, kind, storage backend, opaque key, creation/deletion times. No public URL as an access-control mechanism. |
| `sync_runs` | Trigger, source, start/end, counts, per-record failures; no raw client payload in logs. |
| `audit_events` | Actor type and ID, client/application reference, action, time, redacted metadata; append-only intent. |

For version 2 form maps, `stable_question_key` remains local to one scan version. The proposed question record also carries short visible heading text, section title, and an optional parent branch or repeater key. Repeatable trigger records carry the same context and their opened field schema. Candidate repeatable entries need separate instance keys under that trigger so two entries can answer the same child question independently. No SQL migration or real answer record is created by the local scanner/matcher task; the developer must review any later schema migration before applying it.

The manual test fill uses a **local file record only**, not an `answer_mappings` row. Its immutable `answerSetId` identifies one `testClientKey`, fingerprint of the configured test mailbox, canonical posting key, frozen scan snapshot reference and SHA-256 digest, Save time, and typed `answers[]`. Each answer uses a scan-local `questionKey`; repeated entries additionally share an `entryKey` per item. Values are text/option labels, booleans or checkbox-label arrays, phone/date parts, or an opaque file reference. This record contains dummy values only, lives outside the repo, and is never treated as production approval. See [test fill design](TEST_FILL_DESIGN.md).

The local owner dashboard reads eligible client–posting pairs from existing `jobs` links and existing `resolved_answers`; it does not create a second answer-key record. Saving updates the current answer rows and stamps the review digests. `dashboard_runs` and `dashboard_run_items` persist the fixed command's scope and safe result metadata. They do not store browser-supplied command text, raw client payloads, OTPs, or raw captures. See [SQL 005](../sql/005_owner_dashboard.sql).

## State and invariants

- A posting scan moves through `pending → scanning → needs_verification → verified`, or `blocked/failed`. A reviewed revision creates a new version; it does not rewrite an old one.
- A client application moves through `waiting_for_scan → resolving → needs_review → ready_to_fill → filling → dry_run_ready`, with `blocked/failed` branches. Apply approval is stored per client–job pair before fill. `submitted` is unreachable while the global dry-run gate is active and requires that approval after the gate opens.
- Required questions are `resolved` or `unresolved`; all must be resolved and the answer set approved before filling. Optional-answer resolution is outside the current scope. An application can resume when blockers are cleared.
- Queue retries are idempotent against application and attempt keys. Before any eventual submit, check `(posting_id, applywizz_id)` and the existing submission state again.
- A stopped or stalled attempt records phase, step, safe error code, and previous error history; its queue slot is released. Developer review precedes retry; browser actions are never replayed automatically.
- `resume_parsed` wins where it has the same semantic field as another source. For fields it lacks, use approved profile data. `company_email` is the Zoho application identity and is distinct from a personal or resume email. A missing or invalid value remains unresolved; detailed source and answer policy is Stage 3.
- Every client-scoped record carries or joins to `applywizz_id`/client `id` so operator access can be enforced. Developer access is audited. Exact RLS policies are Stage 4 work.

## Open decisions

Exact `jobs` and CA mapping DDL; canonical ID extraction edge cases; form-map refresh interval; upload-file availability; submission receipt evidence; artifact retention; source data deletion and history. See [ASSUMPTIONS.md](ASSUMPTIONS.md) and [SECURITY_ISSUES.md](SECURITY_ISSUES.md).
Submission history is stored separately from fill completion in `public.submission_attempts`. It records the client–job pair, fill run, sanitized posting/result URL, pre-submit and result capture references, timestamps, and outcome transitions (`submitting` → `submitted` → `success` / `failed` / `unknown`). A unique normalized pair index prevents a repeat until an owner-reviewed failed/unknown attempt receives a manual retry authorization; confirmed success stays guarded. Dashboard run items mirror the safe outcome for review. See the owner-applied [SQL 006 migration](../sql/006_submission_outcomes.sql); it depends on the `fill_runs` table from SQL 004 and the dashboard run tables from SQL 005.
