Status: DRAFT

# Testing and review strategy

The local pipeline and owner-only dashboard are implemented. Automated checks use synthetic data and must not mutate selected working rows. A selected real Oracle dry run still needs owner visual review; tests do not replace inspection of Oracle's dynamic forms. See [answer policy](ANSWER_RESOLUTION.md) for the separate manual answer-quality decision.

For the [manual dummy-answer fill task](../tasks/004-manual-test-fill.md), first prove Save/load and scan-digest binding in a private local store. Synthetic browser fixtures cover every supported control family, conditional reveal, same-label repeaters, multi-page Next traversal, final Submit stop, file upload, redacted reports, and a later-page failure after an earlier page was saved. Mock submission routes and assert zero submission clicks/requests. Only then use a fresh owner-selected Oracle URL and the test mailbox; compare each private page capture and the final visible form with the saved dummy answer set. No real client record or Supabase test-schema write is part of this task.

| Layer | First useful checks | Data and network boundary |
| --- | --- | --- |
| Focused unit/integration | Oracle direct-to-section, OTP-at-unchanged-URL, and last-name state handling; skip hidden/honeypot fields; bounded waits and masked failure capture; canonical posting identity; required-question extraction and field association; resume/client/bank/Claude source order and option validation; in-place dashboard review, stale-review invalidation, fixed command scopes, and run-history results. | Synthetic records in a restricted test schema in the one AWS PostgreSQL database, or isolated in-memory inputs where sufficient. No production-row mutation. |
| Browser fixtures | Scan and fill against sanitized saved Oracle HTML, including changed control IDs, missing choices, conditional fields, and an interrupted page. | Remove names, emails, answers, OTPs, session data, and sensitive HTML before a fixture enters Git. |
| Submission safety | Synthetic browser tests prove `DRY_FILL=true` never clicks Submit; with `DRY_FILL=false`, only an explicit single reviewed pair reaches the mocked Submit control. Database tests cover pre-click logging, click state, final outcome, safe URLs, and duplicate prevention. | Mock employer submission endpoints. Never run safety tests against live submission routes. |
| Selected live dry run | Developer selects one posting and clients, checks login → scan → resolve → dashboard review → fill, and inspects every captured page. Record pass or blocker per phase. | Real client data is allowed only for the selected local dry run; leave `DRY_FILL=true` unless separately authorizing one reviewed submission. |

[Playwright network interception](https://playwright.dev/docs/network) supports route mocking. `corepack pnpm verify` runs lint, typecheck, tests, secret scan, and document/path checks. For login smoke testing, use `pnpm login:smoke --csv <file.csv> [--limit <n>]` or positional arguments with `TEST_EMAIL` configured in `.env`. Dashboard tests use synthetic records; never point them at real client rows. Avoid a large test suite that merely repeats implementation details.

For the [login-phase contract](decisions/ADR-060-oracle-login-phase-state-and-pacing.md), prove that an unknown state or 10-second page-transition timeout pauses only its attempt, produces a masked screenshot when safe, and leaves no OTP, message body, or browser state in logs or stored artifacts. Mock mailbox responses for the synthetic task; live Zoho access remains blocked by [SEC-019](SECURITY_ISSUES.md).

## Review gates

1. Before resolution, a human verifies the initial scan's questions, required flags, choices, and question-to-field links against captures. A scan change creates a new version.
2. Before Apply or CLI submission, the developer saves review for the selected pair. The current answer digest and scan digest must still match that review. Dry-run fill cannot submit. Dashboard Apply in live mode requires confirmation and `DRY_FILL=false` for one pair; CA access is deferred.
3. During fill, compare live question meaning/type/options with the reviewed scan. Pause that application on a material mismatch.
4. After the initial dry-run fill, inspect every page capture for placement and omissions. Later live runs still capture every page.

The owner declined a golden answer-quality eval in this phase. The >0.70 Claude confidence cutoff is not measured accuracy, and automated tests cannot prove a generated fact is true. Focused tests check safe Haiku/Sonnet outcome counts and normalized HTTP/parse failures without logging model content. Record truthfulness as a manual gap in [ENFORCEMENT.md](ENFORCEMENT.md).

## First milestone acceptance

One selected posting scans correctly; required answers for selected linked clients appear as resolved/unresolved with sources; the developer dashboard shows statuses; dry-run fills capture every page and stop before Submit. Synthetic tests exercise the separately gated submit result lifecycle; live submission remains a separate owner action after SQL review and manual readiness review.
