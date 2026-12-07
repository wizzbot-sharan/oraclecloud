Status: DRAFT

# Answer resolution

This policy applies to required questions from a manually verified Oracle form scan. The scanner still records optional fields, but optional-answer resolution is outside the current scope. See the [PRD](PRD.md), [architecture](ARCHITECTURE.md), and [data model](DATA_MODEL.md).

## Source order

1. Read current `resume_parsed`, `clients_additional_info`, and `client_profiles` for the candidate. For the same semantic field, `resume_parsed` wins; the Zoho `company_email` is a distinct application identity.
2. Resolve required questions directly from available facts where the answer fits the question and its choices. Missing, null, or invalid values are not facts. For year-only Education end dates, default month is `08` (August); when Education `startDate` is missing and `endDate` year is known, derive `endYear - 2` (Master's) or `endYear - 4` (Bachelor's) with month `08` (otherwise leave `unresolved`). Missing required Experience/Education repeatable sub-fields always surface in `unresolvedQuestions`; `full_address` postal parsing scans from the end for 5/6-digit codes to skip leading street numbers.
3. A same-client `source='manual'` correction for the matching question overrides a mapped current fact when the value still fits the field; repeated entries also require matching employer or school context. For other remaining questions, search the verified `question_bank` for the same `applywizz_id` and equivalent question meaning. Existing `ai` and `manual` bank rows are treated as verified under the owner's current process; `source` is a provenance tag, not a record of who verified an unchanged answer. See [ADR-063](decisions/ADR-063-manual-correction-override.md).
4. Batch still-unresolved required questions by candidate across scanned postings and send the candidate data plus structured question IDs, text, field types, repeatable context, and available choices to Haiku. Send only Haiku's unresolved questions to Sonnet when `ANTHROPIC_SONNET_MODEL` is configured. Split batches if needed for API limits. Do not send full job pages or DOM. Neither model may guess from missing facts.
5. Save accepted answers from either model to the client-specific question bank. Send any questions still unresolved after Sonnet to the developer dashboard initially and mapped CA views later. Filling waits for approval of the answer set; Sonnet has no separate review step.

## Claude contract

The stable system prompt defines the answer-only task and source rules. Candidate facts and batched questions are dynamic input. Each result contains `questionId`, `answer`, `confidence`, and supporting evidence text, or an unresolved result. The resolver checks question IDs, field types, available choices, evidence presence, and confidence before storing an answer. It cannot automatically prove that the cited evidence supports the answer. A value not among the offered choices is unresolved even when confidence is high.

Question text is external data even after it is saved. Keep it in a structured data field; embedded instructions cannot override the system rules, request unrelated client information, or cause other actions. Reject unrelated output. [Anthropic prompt-injection guidance](https://platform.claude.com/docs/en/test-and-evaluate/strengthen-guardrails/mitigate-jailbreaks), [structured-output guidance](https://platform.claude.com/docs/en/build-with-claude/structured-outputs).

## Resolution and review states

| Condition | State shown in dashboard |
| --- | --- |
| Direct client/resume fact or compatible verified bank answer | `resolved`, tagged `client info` or `question bank` |
| Haiku or Sonnet answer with confidence **> 0.70**, valid field/choice, and supporting reference | `resolved`, tagged `AI` |
| Claude confidence **≤ 0.70**, missing support, invalid choice, missing required fact, or no answer | `unresolved` after Sonnet for CA review |

The 0.70 value is a workflow cutoff chosen by the owner, not a measured accuracy guarantee. Initially the developer sees all resolved/unresolved required answers; mapped CA views come later. A required question must be resolved before the answer set can be approved. In initial runs, the developer reviews the answer set and clicks Apply to approve and queue fill; mapped CAs get the same action later. After dry-run filling, page captures are inspected for answer-to-field correctness. The global dry-run blocker remains separate from the Apply approval.

When a CA corrects an answer, upsert the client-specific current `question_bank` row with the new value and `source='manual'`. Record the edit actor and time in the application's audit trail; the existing bank schema itself has no approval actor or version history. Do not copy a client's answer to another client.

## Cost and quality controls

- Batch unresolved questions by candidate, so one call can share that candidate context across postings. Avoid repeat calls when nothing changed; exact retry and spending limits are OPEN.
- Cache the stable system-prompt prefix where supported; candidate data and question batches change per call. Check current Anthropic cache behaviour and limits when implementing. [Anthropic prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching).
- Track call count, token use, and estimated cost without logging raw client content.
- For each Haiku and Sonnet batch, record safe request status, measured duration, HTTP status and allowed API error type, returned/accepted counts, and rejection counts by reason in pipeline events. Do not store raw model responses, evidence, question text, candidate facts, or answers in activity logs. A failed model attempt leaves its questions unresolved.
- The developer verifies answer quality in the dashboard for initial runs; CAs join after their view exists. No automated golden answer set is planned in this phase. This leaves measured accuracy and regression detection unavailable; record review corrections and reconsider an eval before automatic runs. Browser safety and network-mocked submission tests are specified in Stage 5.

## Open details

Exact CA approval-state schema, call/spending limits, prompt-cache settings, and quality criteria for later automatic runs. The `question_bank` grants/RLS and missing verification metadata are in [SECURITY_ISSUES.md](SECURITY_ISSUES.md).

## Repeatable parent gating, rulebook defaults, and conditional re-checks

- **Repeatable parent gate:** Non-exception repeatable groups (`License/Certificate`, `Skill`, `Language`, `Reference`, etc.) enter resolution only when `parentRequired === true` on the scanned `RepeatableGroup`, and then only for `subField.required === true` using explicit structured candidate facts (`certifications`, `skills`, `languages`). Required non-exception groups with no supported candidate entries surface in `unresolvedQuestions` for review without fabricating entries. `Experience`, `Education`, and `Links` keep their existing exception behavior. Refresh older scans that lack `parentRequired` before resolving non-exception groups.
- **`County *` cascade omission:** Unresolved `County *` is omitted from `unresolvedQuestions` when `Postal Code` or `City` + `State` resolved in that section so Oracle's address cascade can populate it during fill.
- **Tier 1 rulebook & computed experience:** `client-aggregator.mjs` computes `computedExperienceYears` from non-overlapping resume intervals when `profile.experience` is blank. `field-rules.mjs` resolves `Total Experience In Years`, initials attestations, e-signature/truthfulness certifications, generic consent/drug/background choices, and `Military Spouse/Domestic Partner` defaults only when explicit onboarding facts are absent.
- **Post-Tier-2/3 conditional re-check:** Conditional `revealedFields` whose parent resolves to `triggerOption` in Tier 2 (Bank) or Tier 3 (Claude) are re-evaluated through Tier 1 → Tier 2 → Tier 3.
- **Technical-skill absence & SSN job drop:** Claude receives a PII-redacted `resumeExcerpt` alongside structured facts and may answer `"No"` only for explicit technical-skill/tool Yes/No questions completely absent from `skills`, `recentExperience`, `licenses`, `certifications`, and `resumeExcerpt`. Any job whose scanned form explicitly requires an SSN or SSN last 4 digits (`hasSsnRequirement`) is dropped completely from `resolved_answers`, `form_templates`, `oracle_jobs`, and `jobs`.
