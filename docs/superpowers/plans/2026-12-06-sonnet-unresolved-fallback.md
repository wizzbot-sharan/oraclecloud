Status: DRAFT

# Haiku-to-Sonnet Answer Fallback Implementation Plan

**Goal:** For each eligible client and scanned Oracle posting, send only Haiku's unresolved required questions to Sonnet before saving the answer set for dashboard view.

**Architecture:** Keep the existing fact and bank tiers. Reuse the Claude resolver's candidate and question contract for a second call with `ANTHROPIC_SONNET_MODEL` (owner supplies `claude-sonnet-5-5`). Accepted answers from either model use the same field and option checks and client-specific bank write. Any question still unanswered remains unresolved. There is no separate Sonnet review step; the existing Apply gate is unchanged.

**Tech stack:** Node ESM, Anthropic Messages API, PostgreSQL, Vitest.

**Spec:** Owner direction in chat, 2026-12-06; `docs/ANSWER_RESOLUTION.md`.

**Approval:** Owner approved the named change set in chat on 2026-12-06 and requested implementation now. No live model or Oracle action was authorized.

## Global constraints

- No guessing from absent facts in either model prompt. Candidate-specific facts and application rules must support an answer.
- Use a strict `> 0.70` cutoff; `0.70` and below remain unresolved. Confidence is a workflow score, not proof of truth.
- Include available choices, field type, required flag, and repeatable entry context in each model question. Validate returned choices.
- Never overwrite a matching manual bank correction with an AI bank write.
- No real client content in tests or logs. No live Oracle run, submission, or schema migration.

## Review focus

- Haiku resolves all questions: Sonnet makes zero calls.
- Haiku leaves one or more questions: Sonnet receives only those IDs and all available choices.
- Repeatable fields with the same label but different employer or school contexts stay distinct.
- Missing support, invalid choice, malformed response, or API failure leaves the question unresolved.
- Sonnet bank writes remain scoped to the same client and preserve manual corrections.

## Task 1: Resolve contract and prompt

**Files:** `src/resolution/ai-resolver.mjs`, `test/resolution/ai-resolver.test.ts`.

- [x] Add focused tests for `> 0.70`, prompt options and entry context, absent-fact language, and unsupported output remaining unresolved.
- [ ] A separate red-phase run was not captured before implementation; the focused tests now pass.
- [x] Remove Haiku's absent-fact defaults, add Sonnet's fallback instructions, and reuse validation and bank payload logic.
- [x] Run focused test to green.

## Task 2: Chain batch and single-form paths

**Files:** `src/resolution/batch-resolver.mjs`, `src/resolution/resolve-pipeline.mjs`, `scripts/resolve-cli.mjs`, `scripts/oracle-scan-cli.mjs`, `test/resolution/batch-resolver.test.ts`, `test/resolution/resolve-pipeline.test.ts`.

- [x] Test Haiku-complete, Haiku-partial, Sonnet-failure, available options, repeatable context, and per-model counts with synthetic mocks.
- [ ] A separate red-phase run was not captured before implementation; the focused tests now pass.
- [x] Call Sonnet only on Haiku leftovers in both paths. Report separate counts in tier summary and safe run events. Both CLI paths read `ANTHROPIC_SONNET_MODEL` through the shared fallback.
- [x] Run focused tests to green.

## Task 3: Bank safety, policy, and verification

**Files:** `src/resolution/ai-resolver.mjs`, `test/resolution/ai-resolver.test.ts`, `.env.example`, `docs/ANSWER_RESOLUTION.md`, `docs/TESTING.md`, `docs/ENFORCEMENT.md`, `tasks/005-answer-resolution-pipeline.md`, `STATE.md`.

- [x] Test that an AI upsert cannot overwrite `source='manual'` for the same client and question.
- [x] Implement that guard and rerun the focused test.
- [x] Document the Haiku → Sonnet → dashboard path, strict `> 0.70` cutoff, no-guess prompt rule, owner-provided model env var, and manual truthfulness limit.
- [x] Run `corepack pnpm verify`; lint and typecheck passed, 274/275 tests passed, with one unrelated viewer navigation timeout. Secret scan, docs, and tracked-file checks then passed separately.

**Owner review:** The owner supplies `ANTHROPIC_SONNET_MODEL=claude-sonnet-5-5` locally. The owner reviews the diff before merge; there is no live Oracle or submission test in this plan.
