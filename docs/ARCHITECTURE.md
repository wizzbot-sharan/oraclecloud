Status: DRAFT

# Architecture — Oracle application pipeline

Read the [PRD](PRD.md) for scope and [data model](DATA_MODEL.md) for records. This is the current system design. The owner-only dashboard and local pipeline are implemented; Railway deployment, CA access, and production submission remain future work. The owner reports applying the dashboard migration to AWS PostgreSQL; see [environments](ENVIRONMENTS.md) and [ADR-064](decisions/ADR-064-aws-postgres-runtime.md).

## Flow

```mermaid
flowchart LR
  U[CA operator or developer] --> D[Dashboard and API]
  D --> DB[(Owner AWS PostgreSQL)]
  D --> Q[pg-boss queues in Postgres]
  UP[Client and CA APIs] --> SY[Sync worker]
  SY --> DB
  J[Existing jobs table] --> SC[Scan worker]
  Q --> SC
  SC --> FM[Versioned form map]
  FM --> DB
  Q --> RE[Resolution worker]
  DB --> RE
  RE --> CL[Claude API when needed]
  RE --> DB
  Q --> FI[Fill worker]
  DB --> FI
  FI --> Z[Zoho OTP mailbox]
  SC --> O[Oracle candidate site]
  FI --> O
  SC --> A[Artifact store]
  FI --> A
  A -. local runs .-> L[Private laptop folder]
  A -. production .-> S[Private Supabase Storage]
```

## Deployable parts and responsibilities

| Part | Responsibility |
| --- | --- |
| Dashboard and API | Local owner-only viewer lists linked client–posting pairs, shows the selected form and answers, saves review in place, and exposes seven fixed pipeline commands with target preview and run history. Railway and CA access are deferred. |
| Sync worker | On trigger, read active client IDs, fetch each detail object and CA mapping, validate, upsert source tables, and record sync errors. The upstream APIs remain authoritative. |
| Scan worker | Canonicalize a job URL; run Oracle `login_phase` with the scanner identity; inspect pages and fields; save a versioned form map and captures; never submit. |
| Resolution worker | Resolve each client–job–question from current records and approved answers; call Claude only when Stage 3 rules permit; persist source and review state. |
| Fill worker | Run Oracle `login_phase` for the client's Zoho address, recheck the live form, fill approved answers, capture each page, and obey the dry-run and per-application approval gates. |
| Queue | pg-boss on the owner's AWS PostgreSQL database, with job payloads containing identifiers rather than client PII. Separate queue names or job types for sync, scan, resolve, and fill. |

## Owner dashboard and review

The local viewer groups existing `jobs` links by client, with job tabs for the selected client. Selecting a pair loads its scanned form and current answers. Save updates the existing answer rows and records the review time plus scan and answer digests; it does not create a replacement answer set. Any later scan or answer change makes that review stale. Dashboard Apply targets one reviewed pair: dry mode stops at Submit; live mode requires `DRY_FILL=false` and confirmation, and writes a durable submission attempt before clicking. See [ADR-065](decisions/ADR-065-env-gated-single-pair-submission.md).

The seven fixed commands are Sync clients, Parse resumes, Sync jobs, Scan, Resolve, Scan + resolve, and Dry-run fill. Each command previews eligible targets for a specific item, range, or supported unscanned/unresolved scope before starting. Only one dashboard run can be active; run and per-target outcomes are stored in `dashboard_runs` and `dashboard_run_items`, with safe error codes and capture references. These are local owner controls, not CA authorization or a Railway deployment interface. See [Task 006](../tasks/006-owner-dashboard.md) and [SQL 005](../sql/005_owner_dashboard.sql).

The first release implements only Oracle email, OTP, and last-name entry paths. `login_phase` is shared by scan and fill. It recognizes the visible page state after Next, because an OTP prompt can appear without a URL change. It succeeds at `/apply/section/1` only when the application form is visibly loaded, then hands that page to `scan_phase` or `fill_phase`; it is not a universal login framework. See [ADR-060](decisions/ADR-060-oracle-login-phase-state-and-pacing.md) for the approved interaction, timing, and pause rules.

## Form-reading design

The Oracle navigator owns Apply, identity verification, page transitions, and known Oracle quirks. See the empirical [Oracle form specification](ORACLE_FORM_SPEC.md) for topologies (SPA vs. multi-page wizard), section grouping, JET component taxonomy, and live edge cases. The reusable field reader produces a normalized question record: page, prompt, control type, choices, required flag, and locator hints. This keeps variations within Oracle forms manageable without building adapters for unrequested platforms.

Initial scans are manually checked question by question against live pages and captures. A verified scan can guide resolution. During filling, match against live labels, roles, questions, and choices; DOM ID or order changes alone do not invalidate a match. A new, missing, or materially changed question pauses that client and requires a reviewed scan revision. A scan from a test identity does not prove every returning-client branch.

Version 2 scan maps also record a scan-local key, section, nearest visible heading, and conditional or repeater parent for each field. The key links an approved answer to a reviewed question; it is not an Oracle selector. A pure matcher compares a fresh live section to the reviewed version and requires one match for every field and repeater before a dry-run write. A same-label repeater is opened only after a unique context match, then its field schema is rechecked. Missing, changed, or ambiguous matches pause the fill. See [form matching design](FORM_MATCHING_DESIGN.md) and [ADR-061](decisions/ADR-061-contextual-form-matching.md).

## Local manual-answer fill experiment

The earlier dummy-answer fill experiment remains a separate local-only test path. It uses an immutable answer set for a test client alias, posting key, and frozen scan digest; it does not replace production workflow records or approval. See [test fill design](TEST_FILL_DESIGN.md), [task 004](../tasks/004-manual-test-fill.md), and [ADR-062](decisions/ADR-062-local-manual-test-fill.md).

## Scheduling and limits

- Normalize each Oracle URL to lowercased tenant host without default `:443` plus requisition ID. Preserve original URLs; ignore language, site code, route alias, trailing slash, and tracking query for identity. If parsing is uncertain, pause for review.
- A posting may advance to resolution when its own scan is verified; other URLs need not finish first.
- Start with at most three browser processes globally, across scan and fill work. During the first dry-run milestone, allow only one client fill at a time. These are initial controls, not throughput claims; daily volume is still open.
- A blocked client application does not stop another. Retries create attempts under the same application identity.
- The global dry-run gate prevents final submission. Even after it is lifted, each application needs separate approval.
- Deployment alone must not process jobs. The local dashboard manually starts fixed commands after target preview. `DRY_FILL=true` makes Apply a dry fill; `DRY_FILL=false` makes Apply a confirmed submission for one currently reviewed pair. CA access and any Apply-to-queue workflow are future work.

## Storage and connection choices

The owner's AWS PostgreSQL database holds source projections, form and answer metadata, workflow state, and audit events, including during local runs. Local runs keep DOM and page captures in a private laptop folder outside the repo. Production captures are planned for a private Supabase Storage bucket with scoped access and PostgreSQL references. Every fill page is captured. The owner chose manual deletion and no automatic expiry; access and deletion need proof before production. Resumes remain at their upstream location unless a controlled copy is needed for upload. Parsed resume data is in the existing `resume_parsed` table.

Use a persistent direct or session-mode Postgres connection for pg-boss; size connection pools conservatively. The local runtime is configured for AWS PostgreSQL. Railway connectivity and production pool sizing remain unverified and are deferred. [pg-boss](https://github.com/timgit/pg-boss).

## Queue choice and alternatives

| Choice | Fit | Cost or limitation |
| --- | --- | --- |
| **pg-boss on PostgreSQL — selected** | One datastore; transactional enqueue alongside application records; retries and concurrency controls. | Adds queue load and persistent connections to the owner's PostgreSQL database. |
| BullMQ on Redis | Mature Redis backend and broad queue features. | Adds a Redis service and a second operational datastore. |
| BullMQ on Postgres | Current BullMQ supports a Postgres backend and avoids Redis. | Newer backend; its docs identify Redis as more battle-tested. Evaluate if pg-boss fails measured needs. |

[BullMQ backend documentation](https://docs.bullmq.io/guide/postgresql). No version or pricing claim is pinned here; verify at implementation time.

## Security boundary

The current owner-only viewer is local and binds to loopback; it does not yet implement user authentication or CA access. Before remote access, dashboard requests must be scoped to the claimed CA's mapped clients; developer cross-client access requires an explicit role and audit. The shared CA password means the claimed email cannot establish the human actor. Workers use server-side credentials with restricted privileges. The current upstream client APIs and `resume_parsed` grants are tracked in [SECURITY_ISSUES.md](SECURITY_ISSUES.md); see [SECURITY.md](SECURITY.md) for the chosen controls and accepted gaps.
