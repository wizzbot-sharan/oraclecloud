Status: DRAFT

# Answer resolution

This policy applies to required questions from a manually verified Oracle form scan. The scanner still records optional fields, but optional-answer resolution is outside the current scope. See the [PRD](PRD.md), [architecture](ARCHITECTURE.md), and [data model](DATA_MODEL.md).

## Source order

1. Read current `resume_parsed`, `clients_additional_info`, and `client_profiles` for the candidate. For the same semantic field, `resume_parsed` wins; the Zoho `company_email` is a distinct application identity.
2. Resolve required questions directly from available facts where the answer fits the question and its choices. Missing, null, or invalid values are not facts. For year-only Education end dates, default month is `08` (August); when Education `startDate` is missing and `endDate` year is known, derive `endYear - 2` (Master's) or `endYear - 4` (Bachelor's) with month `08` (otherwise leave `unresolved`). Missing required Experience/Education repeatable sub-fields always surface in `unresolvedQuestions`; `full_address` postal parsing scans from the end for 5/6-digit codes to skip leading street numbers.
3. For remaining questions, search the verified `question_bank` for the same `applywizz_id` and equivalent question meaning. Reuse only when the stored value fits the current field type and choices. Existing `ai` and `manual` bank rows are treated as verified under the owner's current process; `source` is a provenance tag, not a record of who verified an unchanged answer.
4. Batch still-unresolved required questions by candidate across scanned postings and send the candidate data plus structured question IDs, text, field types, and available choices to Claude. Split a batch if needed for API limits. Do not send full job pages or DOM.
5. Send any remaining unresolved questions to the developer dashboard initially and mapped CA views later. Filling waits for approval of the answer set.

## Claude contract

The stable system prompt defines the answer-only task and source rules. Candidate facts and batched questions are dynamic input. Each result contains `question_id`, `answer`, `confidence`, and a supporting client-field or resume-passage reference, or an unresolved result. The resolver checks question IDs, field types, available choices, evidence references, and confidence before storing an answer. A value not among the offered choices is unresolved even when confidence is high.

Question text is external data even after it is saved. Keep it in a structured data field; embedded instructions cannot override the system rules, request unrelated client information, or cause other actions. Reject unrelated output. [Anthropic prompt-injection guidance](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks), [structured-output guidance](https://platform.claude.com/docs/en/build-with-claude/structured-outputs).

## Resolution and review states

| Condition | State shown in dashboard |
| --- | --- |
| Direct client/resume fact or compatible verified bank answer | `resolved`, tagged `client info` or `question bank` |
| Claude answer with confidence **> 0.80**, valid field/choice, and supporting reference | `resolved`, tagged `AI` |
| Claude confidence **≤ 0.80**, missing support, invalid choice, missing required fact, or no answer | `unresolved` for CA review |

The 0.80 value is a workflow cutoff chosen by the owner, not a measured accuracy guarantee. Initially the developer sees all resolved/unresolved required answers; mapped CA views come later. A required question must be resolved before the answer set can be approved. In initial runs, the developer reviews the answer set and clicks Apply to approve and queue fill; mapped CAs get the same action later. After dry-run filling, page captures are inspected for answer-to-field correctness. The global dry-run blocker remains separate from the Apply approval.

When a CA corrects an answer, upsert the client-specific current `question_bank` row with the new value and `source='manual'`. Record the edit actor and time in the application's audit trail; the existing bank schema itself has no approval actor or version history. Do not copy a client's answer to another client.

## Cost and quality controls

- Batch unresolved questions by candidate, so one call can share that candidate context across postings. Avoid repeat calls when nothing changed; exact retry and spending limits are OPEN.
- Cache the stable system-prompt prefix where supported; candidate data and question batches change per call. Check current Anthropic cache behaviour and limits when implementing. [Anthropic prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching).
- Track call count, token use, and estimated cost without logging raw client content.
- The developer verifies answer quality in the dashboard for initial runs; CAs join after their view exists. No automated golden answer set is planned in this phase. This leaves measured accuracy and regression detection unavailable; record review corrections and reconsider an eval before automatic runs. Browser safety and network-mocked submission tests are specified in Stage 5.

## Open details

Exact CA approval-state schema, call/spending limits, prompt-cache settings, and quality criteria for later automatic runs. The `question_bank` grants/RLS and missing verification metadata are in [SECURITY_ISSUES.md](SECURITY_ISSUES.md).
