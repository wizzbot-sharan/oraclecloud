Status: DRAFT

# Runtime environments and data

| Aspect | Local development and selected dry runs | Railway deployment |
| --- | --- | --- |
| Application code | Same reviewed commit as production target; run phases manually. | Built from reviewed `main`; no processing starts merely because code deployed. |
| Structured data | The owner's **single AWS PostgreSQL database**, including selected real clients for live dry runs. The owner reports applying SQL 005; a fresh local viewer query returned 48 linked pairs. | The same database is the future target. Railway connection and deployment are deferred. |
| Automated test writes | Dedicated test schema and restricted role in that same database; never write real working rows. | No automated test execution against working rows. |
| Page captures/DOM | Private laptop folder outside the repo. | Private Supabase Storage bucket; Postgres stores opaque references. |
| Dashboard | Local owner-only viewer at loopback; current access is limited by keeping the viewer local. Supabase Auth-backed developer login is a future access-control milestone, not part of this local dashboard. | Future role model; Railway and CA access are deferred. |
| Secrets | Local environment configuration outside Git. | Railway/Supabase environment configuration, not repository files. |

The owner creates and maintains the single AWS PostgreSQL database and its backups. Its existing tables serve real workflows, so local runs use explicit selected client IDs and posting keys, retain run/attempt IDs, and keep `DRY_FILL=true` unless the owner deliberately opens the global gate for one reviewed pair. A separate test schema reduces accidental test writes but does not provide the resilience of a separate database. The local dashboard connection was exercised in this task; test-role isolation and future Railway connection still need proof.

`.env.example` sets `DRY_FILL=true`. In this mode, fill captures every page and stops at Submit. With `DRY_FILL=false`, dashboard Apply requires confirmation or the CLI requires `--submit`; each is limited to one reviewed client–job pair. The runner writes a database attempt before clicking; it records the click and then the observed result. It strips URL query strings, and stores only safe outcome metadata plus private capture references. Unknown outcomes and interrupted attempts require developer review and cannot be retried automatically. `sql/006_submission_outcomes.sql` must be reviewed and manually applied by the owner before this mode can submit; the viewer never applies migrations. Railway remains deferred.

The owner separately chose a disposable **dummy-only manual test store** outside the repo for [Task 004](../tasks/004-manual-test-fill.md). It is not a second application database, does not contain real clients, and is not used by Railway. The terminal run still uses the authorized test mailbox and keeps Submit blocked. Production answer mappings and selected real-client dry runs remain on the single AWS PostgreSQL database.

Supabase Auth stores the developer password; an application table stores role/active status, not password material. See [Supabase password Auth](https://supabase.com/docs/guides/auth/passwords) and [user management](https://supabase.com/docs/guides/auth/managing-user-data). The shared future CA password and its impersonation risk remain as recorded in [SECURITY.md](SECURITY.md).

Exact database/schema names, local capture path and permissions, storage bucket policy, credentials, Railway service variables, and Auth token behavior are OPEN. No real values belong in this repo.
