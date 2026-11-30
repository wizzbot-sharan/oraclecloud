Status: DRAFT

# Runtime environments and data

| Aspect | Local development and selected dry runs | Railway deployment |
| --- | --- | --- |
| Application code | Same reviewed commit as production target; run phases manually. | Built from reviewed `main`; no processing starts merely because code deployed. |
| Structured data | The owner's **single Supabase database**, including selected real clients for live dry runs. | The same database. There is no separate staging project. |
| Automated test writes | Dedicated test schema and restricted role in that same database; never write real working rows. | No automated test execution against working rows. |
| Page captures/DOM | Private laptop folder outside the repo. | Private Supabase Storage bucket; Postgres stores opaque references. |
| Dashboard | Developer email/password initially, with Supabase Auth identity and a restricted developer-role record. CA views come later. | Same role model; CA access only when its milestone is enabled. |
| Secrets | Local environment configuration outside Git. | Railway/Supabase environment configuration, not repository files. |

The owner creates and maintains the single database and its backups. Its existing tables serve real workflows, so local dry runs use explicit selected client IDs and posting keys, retain run/attempt IDs, and keep the global submission blocker closed. A separate test schema reduces accidental test writes but does not provide the resilience of a separate database. Access checks and connection configuration must be proven before implementation.

The owner separately chose a disposable **dummy-only manual test store** outside the repo for [Task 004](../tasks/004-manual-test-fill.md). It is not a second application database, does not contain real clients, and is not used by Railway. The terminal run still uses the authorized test mailbox and keeps Submit blocked. Production answer mappings and selected real-client dry runs remain on the single Supabase database.

Supabase Auth stores the developer password; an application table stores role/active status, not password material. See [Supabase password Auth](https://supabase.com/docs/guides/auth/passwords) and [user management](https://supabase.com/docs/guides/auth/managing-user-data). The shared future CA password and its impersonation risk remain as recorded in [SECURITY.md](SECURITY.md).

Exact database/schema names, local capture path and permissions, storage bucket policy, credentials, Railway service variables, and Auth token behavior are OPEN. No real values belong in this repo.
