Status: DRAFT

# Assumptions and open items

| Status | Item | Resolve in |
| --- | --- | --- |
| CONFIRMED | Initial client count is 150–200; possible growth is 500–1,000. | Stage 1 |
| CONFIRMED | `jobs` already contains Oracle URLs and links only eligible clients. | Stage 1 |
| CONFIRMED | Client application mailboxes are Zoho mailboxes the system is authorized to read. | Stage 1 |
| CONFIRMED | Approved client data includes sensitive answers usable for applications. | Stage 1 |
| OPEN | Daily job and application volume; three browser processes and one initial fill are provisional limits. | Implementation |
| OPEN | Exact schema and ownership of the existing `jobs` and CA mapping tables. | Before migrations |
| CONFIRMED | The supplied `question_bank` DDL has client-specific answer, source, and confidence fields, but no reviewer or approval timestamp. | Stage 3 |
| OPEN | Whether a scanner identity creates an external draft or other persistent candidate record. | First live scan |
| CONFIRMED | Canonical Oracle posting key is normalized tenant host plus requisition ID; original URL is retained. | Stage 2 |
| CONFIRMED | Initial scans require manual question-to-field verification; live fills recheck the form. | Stage 2 |
| CONFIRMED | Manual fill testing uses a private local dummy-answer store bound to one test client alias, posting, and frozen scan; it stops at Submit without Supabase writes. | Task 004 |
| VERIFY | The owner's dummy S3 file is reachable through an allowed HTTPS S3 object URL; `s3://` access and AWS credentials are outside the first test flow. | Before file-upload live proof |
| VERIFY | The fifth dry-run fill's page 4 `fill_failed` may be an actionability timeout on Oracle's styled race checkbox. A synthetic fixture reproduces that failure and the writer now uses the visible label, but a new live report must confirm the original cause. | Task 004 live rerun |
| OPEN | Form-map refresh interval and handling of unusual client-specific conditional questions. | Implementation |
| CONFIRMED | Upstream APIs are the source for client and CA mapping data; `resume_parsed` wins overlapping field conflicts. | Stage 2 |
| CONFIRMED | Local runs keep captures on the laptop for now. | Stage 2 |
| CONFIRMED | Production page captures use a private Supabase Storage bucket and Postgres references; access-policy proof remains OPEN. | Stage 4 |
| CONFIRMED | Every fill page is captured, including later live fills; local captures stay on laptop, structured data uses the owner's AWS PostgreSQL database. Production capture storage remains planned for Supabase Storage. | Stage 4; provider updated by ADR-064 |
| CONFIRMED | No automatic artifact expiry; owner deletes manually. This remains a security risk. | Stage 4 |
| OPEN | Local folder protection, bucket policies, deletion completeness, and video/trace capture policy. | Before production |
| CONFIRMED | Required-field source order is current resume/client data, verified bank, then Claude; answers above 0.80 with valid choices and support are resolved. | Stage 3 |
| CONFIRMED | Initial answer quality review is manual in the CA dashboard; approve the answer set before filling and inspect filled captures afterward. | Stage 3 |
| OPEN | Exact spending/retry limits, approval-state schema, and quality criteria before future automatic runs. | Implementation |
| CONFIRMED | Do not persist Oracle login sessions; mapped Zoho mailbox OTP with bounded polling, no OTP/token logs. | Stage 4 |
| OPEN | Zoho API details, mailbox isolation/token scope, and polling limits. | Before login integration |
| SUPERSEDED | Local and Railway use one Supabase database; automated tests use a restricted test schema. | Stage 5; database provider superseded by ADR-064. Railway is deferred; test-schema isolation remains OPEN. |
| CONFIRMED | Local runtime uses the owner's single AWS PostgreSQL database; SQL 005 was owner-reported applied and the fresh viewer query returned 48 linked pairs. Railway access remains deferred. | ADR-064; ENVIRONMENTS.md |
| OPEN | Exact test schema/role, database connection settings, and isolation proof. | Before tests |
| OPEN | How to prove an application was submitted and how outside submissions are discovered. | Before live submissions |
| CONFIRMED | Owner chose headless Oracle, browser-property changes intended to reduce detection, and human-paced server-visible actions; CAPTCHA/MFA pause. | Stage 4 |
| VERIFY | Employer-site terms and permission for the chosen browser behavior. | Before production |
| VERIFY | Client/owner/operator locations, applicable privacy/transfer rules, and upstream consent scope. | Before compliance claim |
| CONFIRMED | CAs sign in with synchronized email and one shared environment-held password; developer has a separate password account. Human CA attribution is unreliable. | Stage 4 |
| CONFIRMED | No application session expiry; manual account removal in database, with active-role checks on sensitive requests planned. | Stage 4 |
| OPEN | Exact encryption at rest/in transit configuration, local disk protection, Auth token lifetime, and account revocation proof. | Stage 8/before production |
| SUPERSEDED | Planned initial dashboard uses Supabase Auth developer identity; CA view and Apply follow later. | Stage 5 plan; current dashboard is local owner-only with no login, per ADR-064 and Task 006 |
| SUPERSEDED | Planned developer/CA Apply immediately queues fill, with a separate global submission gate. | Stage 5 plan; CA Apply remains deferred; local developer Submit is specified in Task 007 |
| CONFIRMED | Local owner dashboard starts fixed commands after target preview and saves review in place. Dry-run fill requires current review; a separate single-pair Submit requires `DRY_FILL=false` and current review. | Task 006 and Task 007; ENFORCEMENT R04/R12 |
| CONFIRMED | Git-linked Railway deploys reviewed `main`; deployment alone processes no jobs. The owner applies reviewed versioned SQL manually. | Stage 5 |
| CONFIRMED | On an application stall/error, record phase/step and safe code, release queue slot, continue other work; developer reviews before retry. | Stage 5 |
| OPEN | Exact progress timeout, queue lease release, trigger buttons, backup/restore procedure, external alert thresholds, and first production health checks. | Implementation |
| OPEN | Git/GitHub repository setup; current workspace is not a Git repository. | Stage 8 |
