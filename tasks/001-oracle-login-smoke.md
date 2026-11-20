Status: DRAFT

# Task: Reusable Oracle login and batch smoke runner

## Why and scope

- **Result:** One reusable `loginPhase` reaches `/apply/section/1` for each selected Oracle posting. A small runner reports success or a safe blocker per posting and stops there.
- **In scope:** Sequential runs with the dedicated test mailbox; Apply, visible email and terms controls, direct first-section or OTP branch, known last-name branch, bounded Zoho polling, and masked failure captures. The owner selected four additional public postings for a live login check on 2026-11-20. The runner supports batch execution from CSV (`--csv <path>` with optional `--limit <n>`) and auto-loads `TEST_EMAIL` from local `.env`.
- **First live URLs:** `https://fa-exty-saasfaprod1.fa.ocs.oraclecloud.com:443/hcmUI/CandidateExperience/en/job/118941` (OTP sender domain observed: `howmet.com`) and `https://eofe.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_3001/requisitions/preview/82022` (observed: `people.bny.com`). These are public postings, not client records.
- **Out of scope:** Real client identities, scan/fill fields, uploads, later application sections, submission, database writes, Zoho API changes, and deployment.
- **References:** [ADR-060](../docs/decisions/ADR-060-oracle-login-phase-state-and-pacing.md), [architecture](../docs/ARCHITECTURE.md), [testing](../docs/TESTING.md), [SEC-019](../docs/SECURITY_ISSUES.md), [plan-before-code](../skills/plan-before-code/SKILL.md).

## Choices for owner approval

- **Options:** A reusable login function plus a thin URL-list runner can be shared by scan and fill later; a one-off browser script is quicker but would duplicate or move the login logic later.
- **Selected:** Reusable function plus runner, confirmed by owner on 2026-11-20. Use the supplied Zoho inbox/message API as it exists; no API modification is available. SEC-019 remains OPEN, so this first live scope uses only the designated test mailbox.
- **Approval record:** The owner approved task drafting, then requested implementation of the reusable login function on 2026-11-20. Amendments on 2026-11-20 added CSV input (`--csv`, `--limit`), auto-loading `TEST_EMAIL` from `.env`, dynamic host-aware and Oracle relay mail matching, 5-second hydration wait, URL-only `/apply/section/1` confirmation, accessible checkbox handling (Terms & Privacy Policy), and 400–600 ms action pacing.
- **Proposed implementation files for later review:** `src/oracle/login-phase.mjs`, `scripts/oracle-login-smoke.mjs`, `test/oracle-login-phase.test.ts`, `package.json`, `pnpm-lock.yaml`, `tsconfig.json`, `.env.example`, and this task handoff. Pin Playwright to the runnable package version; do not rely on a global install.

## Login and mailbox contract

1. Run one posting at a time in a fresh browser context. Use only visible, labeled controls; skip hidden and honeypot inputs. Leave 400–600 ms between sequential DOM interactions. Record a request time and the latest inbox message IDs immediately before Next.
2. Handle consent via `handleConsentCheckbox`: resolves modal dialog links for terms or privacy, uses accessible `getByRole('checkbox')` with `{ force: true }` and button/label fallback to handle visually hidden inputs, and re-verifies checked state after email entry.
3. After Next, detect the visible state and URL within 10 seconds. The URL path ending in `/apply/section/1` confirms arrival at the first section; a known last-name prompt uses a separately supplied, verified test surname and pauses if it is unavailable; an OTP prompt starts mailbox polling. An unknown state or challenge pauses that posting.
4. For OTP, call `GET https://zoho-mail-reader.onrender.com/api/zoho/ui/inbox` for only the test email with `limit=10&start=1`, then repeat every 10 seconds for at most 3 minutes. Match sender explicitly, by job URL tenant host, Oracle Cloud relay domains (`*.ocs.oraclecloud.com`), or fallback to verification subject keywords.
5. Call `GET https://zoho-mail-reader.onrender.com/api/zoho/ui/message` only for the single matching message, using `accountId` from inbox and its `folderId` and `messageId`. Read plain text or HTML in memory, require one unambiguous six-digit code, enter it in one visible verification box or six segmented inputs (resolving named digit roles or visible textbox count), click Verify, and check for the first section. Pause on an unknown OTP layout. Never call the all-users endpoint, log an OTP/body, or resend automatically.
6. On failed action, timeout, invalid code, or unexpected state, mask email, OTP, and other displayed personal data in a screenshot saved privately outside the repo when safe. Record only posting key, phase, safe error code, URL, and elapsed time. Close the context and continue the next URL. Do not save authentication state or advance the form.

## Acceptance criteria

- [x] The reusable function returns success for `/apply/section/1` and leaves its page available for scan or fill.
- [x] The runner accepts an explicit URL list or CSV file (`--csv <file> [--limit <n>]`) with dynamic tenant host / Oracle relay sender resolution or explicit domain; auto-loads `TEST_EMAIL` from `.env`; processes URLs sequentially; never fills application fields or submits.
- [x] Direct, OTP-at-unchanged-URL, last-name, honeypot, unrelated mail arriving between polls, stale or multiple matching messages, dynamic host matching, relay matching, subject keyword fallback, timeout, invalid OTP, and unknown/challenge screens have focused synthetic tests.
- [x] Mail access is limited to the named inbox and one selected message per attempt; no OTP, body, identity, or browser session appears in reports or repository artifacts.
- [x] A failure pauses only its posting, produces a masked private screenshot when safe, and allows the next posting to run.
- [x] Selected live runs reached the first form on four owner-supplied postings, with no submission.

## Test plan

- **Automated:** Run the focused Vitest login tests, then `corepack pnpm verify`. Mock Oracle and Zoho network responses; block employer submission requests in browser safety tests.
- **Selected live check:** No Supabase test schema or data is involved. Use only the dedicated test mailbox and owner-supplied public job URLs, one at a time. Each Next can send an OTP and accept site terms; Oracle may create a candidate profile or draft. Keep the global submission gate closed; the runner has no submit path.
- **Evidence:** Safe per-posting outcome, canonical URL, phase, elapsed time, and masked failure screenshot reference outside the repo. No raw email, OTP, page HTML, or client record.

## Handoff

- **Status:** Reusable function and runner implemented; four selected live login checks passed; dynamic CSV runner, accessible consent check, 400-600ms pacing, and host-aware OTP resolution verified with 20 unit tests. Later form pages and real client fills remain outside this task.
- **Changes and checks completed:** `src/oracle/login-phase.mjs`, `scripts/oracle-login-smoke.mjs`, focused tests, Playwright 1.64.1 dependency/lockfile, `.env.example`, and TypeScript include path. Runner usage supports `pnpm login:smoke --csv <file.csv> [--limit <n>]` and positional arguments. Auto-loads `TEST_EMAIL` from local `.env`. Features 5-second hydration wait for buttons, URL-only `/apply/section/1` arrival check, dynamic host/relay OTP sender resolution, accessible checkbox handling (Terms & Privacy Policy), 400–600 ms deliberate pacing, and both single/segmented OTP inputs. `corepack pnpm verify` passed with 20 unit tests.
- **Live results:** UCM 6648 — OTP from `uchicagomedicine.org`, ready at `/apply/section/1` (41 s); IP Global 2004975 — OTP from `workflow.email.us-phoenix-1.ocs.oraclecloud.com`, ready (35 s); DP World 28277 — direct entry, ready (16 s); Subaru 2406 — OTP from `subaru.com`, ready (39 s). Initial diagnostic attempts paused safely; final attempts did not fill application fields or submit.
- **Blockers and next action:** SEC-019 remains OPEN. The returning-candidate last-name branch, competing mail from the same sender domain, and newly added UI variants were not exercised live. Review these results, then plan a selected scan task that reads the first form without submission.
