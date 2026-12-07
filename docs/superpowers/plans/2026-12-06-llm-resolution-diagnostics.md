Status: DRAFT

# LLM resolution diagnostics plan

**Approval:** On 2026-12-06, the owner approved adding safe per-model outcome counts and API/parse error codes after the two latest Resolve runs showed zero accepted Sonnet answers.

**Goal:** Make a future Resolve run explain why Haiku or Sonnet accepted no answers without storing client content or model response text.

## Choices

- Store raw model responses: easiest to debug but violates the project's no-client-content logging boundary.
- Store only safe request and validation outcomes in existing pipeline event JSON: chosen; enough to distinguish model abstention, invalid output, and API failure.

## Change set

- `src/resolution/ai-resolver.mjs`: return request status, HTTP status, measured duration, response count, accepted count, unknown question IDs, and validation rejection counts. Keep response text out of diagnostics and logs.
- `src/resolution/batch-resolver.mjs`: write one safe event for each attempted Haiku/Sonnet batch, with `completed` only for a valid response and bounded error codes otherwise.
- `test/resolution/ai-resolver.test.ts` and `test/resolution/batch-resolver.test.ts`: synthetic HTTP, parse, abstention, and batch-event checks.
- `docs/ANSWER_RESOLUTION.md`, `docs/TESTING.md`, `tasks/005-answer-resolution-pipeline.md`, and `STATE.md`: policy and handoff updates.

No SQL, schema, model prompt, Oracle action, or real client run is in scope. `DRY_FILL=true` remains the submission blocker. The existing `pipeline_events.details` JSONB stores numeric counters only.

## Acceptance and checks

1. A valid model response records accepted and rejected counts that account for every requested question; counts contain no answer or candidate text.
2. HTTP failure, network failure, empty response, invalid JSON, invalid schema, and SDK failure have distinct safe statuses. An unsuccessful model pass leaves its questions unresolved.
3. Batch events record actual per-model duration, not the time between events. A failed model pass has a safe error code.
4. Focused resolution tests, ESLint, TypeScript, doc checks, secret scan, and diff check pass. If the full suite is run, report the known viewer timeout separately.

**Pause/rollback:** Stop before any change requiring raw response storage or schema changes. Revert only these diagnostics fields/events if they cause a regression; existing answer resolution behavior stays the same.
