Status: DRAFT

# Product requirements — Oracle application automation

## Goal and first milestone

Prepare accurate Oracle Recruiting Cloud applications for eligible clients linked to a job. The first walking skeleton is one selected client and posting: scan, resolve, review, fill, capture every page, and stop before submission. Then expand the same posting to its selected linked clients. A blocked application has a recorded reason and does not stop other clients.

Live submission remains disabled by default. Locally, the owner-controlled `DRY_FILL=false` setting opens the global gate, and dashboard Apply with confirmation approves exactly one currently reviewed pair. CA access and Railway submission remain future work; successful site submission still requires review of Oracle's resulting page and database outcome record.

## Users and scale

- Initial scale: 150–200 clients; potential scale: 500–1,000. Daily application volume is OPEN.
- Each operator sees only clients assigned through the operator–client mapping.
- Developer access can filter across operators and clients. Access controls are defined in Stage 4.

## Workflow

1. Read Oracle job URLs and already-eligible client links from the existing `jobs` table.
2. Scan each unique job URL once using a dedicated, authorized Zoho test identity. Enter the application flow but never submit during scanning.
3. Save a versioned form map: observed page order, DOM, questions, choices, required status, and locator hints. Storage and retention controls are decided in Stages 2 and 4.
4. Create a client–job–question–answer mapping for required fields from approved client data, parsed resume data, the verified question bank, and Claude-assisted resolution where needed.
5. Initially show the developer the scanned form preview and resolved/unresolved required answers. Add mapped CA views later. Preserve unresolved items for review.
6. For each client, enter the live flow with approved client contact details. Use authorized Zoho mailbox access for OTP where available; handle a returning-candidate last-name prompt and prefilled fields. Check the live form against the map before filling.
7. Fill and capture each page, including in eventual live runs. In the current milestone, stop before final submission. Log any blocker, pause that client, and continue with the next.

The preview is a review aid, not a guarantee that the live page is identical. The form may differ by candidate history, answers, or employer configuration.

## Required behaviour

- Never invent client facts. Unresolved, conflicting, or unverified answers go to review before an application proceeds.
- Approved client-specific sensitive answers may be reused. Provenance, freshness, and conflict rules are defined in Stage 3.
- Pause and log CAPTCHA, inaccessible OTP, unreadable or unfillable fields, and material form differences; continue other clients.
- Prevent more than one submitted application per client and Oracle job ID. Flag known outside applications for review.
- Preserve enough status to distinguish scan, resolution, blocked, dry-run filled, approved, submitted, and failed states; precise states are defined in Stage 2.

## First-milestone acceptance

- One Oracle posting is scanned and its questions are visible in the developer dashboard.
- One selected linked client's required answers are visible as resolved or unresolved, with source and review status. Expansion to more linked clients is the next milestone.
- The selected reachable client application is filled in dry-run mode, with every page captured for manual review and no final submission.
- Each unreachable or incomplete application has a specific recorded blocker; processing continues for other clients.
- No client–job pair can be submitted twice by this system.

## First-release non-goals

- Job discovery or scraping for new jobs.
- Application platforms other than Oracle Recruiting Cloud.
- CAPTCHA solving, account-password login flows, or automatic eligibility decisions. Email OTP through authorized Zoho mailboxes is in scope.
- Automatic final submission without separate approval for each client application.

## Open details

See [ASSUMPTIONS.md](ASSUMPTIONS.md), [architecture](ARCHITECTURE.md), [answer policy](ANSWER_RESOLUTION.md), [security](SECURITY.md), and [testing](TESTING.md). The existing [reference document](../reference_document.rtf) was deferred when Stage 7 was shortened; reconcile it before browser implementation. It is not an approved implementation guide.

## Decisions

See [decision records](decisions/).

## Source notes to verify against target sites

- [Oracle's application-flow guide](https://docs.oracle.com/en/cloud/saas/talent-management/fajaf/candidates-apply-using-the-job-application-flow.html) describes different entry paths for new and returning candidates.
- [Oracle's identity-verification guide](https://docs.oracle.com/en/cloud/saas/talent-management/faush/email-and-sms-for-candidate-identity-verification-and.html) describes email codes and prefilled returning-candidate data.
- [Playwright locator guidance](https://playwright.dev/docs/locators) supports user-facing locators and live DOM resolution. These documents do not prove a specific employer's form structure; a target-site scan is still needed.
