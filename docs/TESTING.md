Status: DRAFT

# Testing and review strategy

The first implementation task sequence uses synthetic client, job, and form data. A selected real Oracle dry run follows owner review of that sequence. Tests support the real login, scan, resolver, dashboard, and fill review; they do not replace live inspection of Oracle's dynamic forms. See [answer policy](ANSWER_RESOLUTION.md) for the separate manual answer-quality decision.

For the [manual dummy-answer fill task](../tasks/004-manual-test-fill.md), first prove Save/load and scan-digest binding in a private local store. Synthetic browser fixtures cover every supported control family, conditional reveal, same-label repeaters, multi-page Next traversal, final Submit stop, file upload, redacted reports, and a later-page failure after an earlier page was saved. Mock submission routes and assert zero submission clicks/requests. Only then use a fresh owner-selected Oracle URL and the test mailbox; compare each private page capture and the final visible form with the saved dummy answer set. No real client record or Supabase test-schema write is part of this task.

| Layer | First useful checks | Data and network boundary |
| --- | --- | --- |
| Focused unit/integration | Oracle direct-to-section, OTP-at-unchanged-URL, and last-name state handling; skip hidden/honeypot fields; bounded waits and masked failure capture; canonical posting identity; required-question extraction and field association; resume/client/bank/Claude source order and option validation; developer access; queue idempotency and attempt states. | Synthetic records in a restricted test schema in the one Supabase database, or isolated in-memory inputs where sufficient. No production-row mutation. |
| Browser fixtures | Scan and fill against sanitized saved Oracle HTML, including changed control IDs, missing choices, conditional fields, and an interrupted page. | Remove names, emails, answers, OTPs, session data, and sensitive HTML before a fixture enters Git. |
| Submission safety | Network-mocked scan and dry-run fill prove that no real submit request reaches Oracle; test gate closed, gate open without Apply approval, and duplicate attempt. | Block or mock all employer submission endpoints. Do not run safety tests against live submission routes. |
| Selected live dry run | Developer selects one posting and clients, checks login → scan → resolve → dashboard review → fill, and inspects every captured page. Record pass or blocker per phase. | Real client data is allowed only for the selected local dry run; global submission gate stays closed. |

[Playwright network interception](https://playwright.dev/docs/network) supports route mocking. `corepack pnpm verify` runs lint, typecheck, tooling tests, secret scan, and document/path checks. For login smoke testing, use `pnpm login:smoke --csv <file.csv> [--limit <n>]` or positional arguments with `TEST_EMAIL` configured in `.env`. Add focused application tests only with approved implementation tasks. Avoid a large test suite that merely repeats implementation details.

For the [login-phase contract](decisions/ADR-060-oracle-login-phase-state-and-pacing.md), prove that an unknown state or 10-second page-transition timeout pauses only its attempt, produces a masked screenshot when safe, and leaves no OTP, message body, or browser state in logs or stored artifacts. Mock mailbox responses for the synthetic task; live Zoho access remains blocked by [SEC-019](SECURITY_ISSUES.md).

## Review gates

1. Before resolution, a human verifies the initial scan's questions, required flags, choices, and question-to-field links against captures. A scan change creates a new version.
2. Before fill, the developer initially reviews all required answers and clicks Apply. Later, a mapped CA can do the same for assigned clients.
3. During fill, compare live question meaning/type/options with the reviewed scan. Pause that application on a material mismatch.
4. After the initial dry-run fill, inspect every page capture for placement and omissions. Later live runs still capture every page.

The owner declined a golden answer-quality eval in this phase. The >0.80 Claude confidence cutoff is not measured accuracy, and automated tests cannot prove a generated fact is true. Record this as a manual gap in [ENFORCEMENT.md](ENFORCEMENT.md).

## First milestone acceptance

One selected posting scans correctly; required answers for selected linked clients appear as resolved/unresolved with sources; the developer dashboard shows statuses; each reachable client has a dry-run fill and all page captures, with no submission; blockers identify phase and error without stopping other applications.
