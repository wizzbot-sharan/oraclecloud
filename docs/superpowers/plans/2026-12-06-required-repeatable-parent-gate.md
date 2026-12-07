Status: DRAFT

# Required Repeatable Parent Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox syntax for tracking.

**Goal:** Resolve required inner fields in License/Certificate, Skill, Language, and other repeatable groups only when their parent section is required, while preserving the Experience, Education, and Links exceptions.

**Architecture:** The scanner records the parent block's required marker separately from each subfield's required marker. The resolver gates nonexception groups on the parent, creates entries only from explicit candidate facts, and sends their still-unresolved required subfields through the existing bank → Haiku → Sonnet path. Missing evidence remains unresolved for dashboard review.

**Tech stack:** Node ESM, Playwright, PostgreSQL, Anthropic Messages API, Vitest.

**Spec:** Owner direction in chat, 2026-12-06; `docs/ANSWER_RESOLUTION.md`; Task 005.

**Approval:** Plan expansion requested by owner on 2026-12-06. Implementation approval is pending.

## Global constraints

- Parent and inner requiredness are independent. For nonexception repeatables, both must be true before an inner field enters resolution.
- Experience, Education, and Links keep their current entry population behavior, independent of parent requiredness.
- Use only current, explicit candidate facts. Do not invent a license, certificate, skill, language, entry count, date, or issuer.
- Preserve offered options and repeatable entry context through bank, Haiku, Sonnet, and answer validation. AI acceptance remains strictly `> 0.70` with evidence; manual corrections retain precedence.
- An absent or unknown parent marker must not silently become optional. Refresh older scans before resolving nonexception groups; unresolved required groups remain visible for review.
- No schema migration, submission, or client data in fixtures or logs. Live verification scope is job 44869 only; `DRY_FILL=true` remains in force.

## Review focus

- Optional License/Language parent with a required inner field: no entry or unresolved question is created.
- Required parent with an optional inner field: that inner field is skipped.
- Required parent with supported certificate/skill facts: create distinct entry keys, reconcile offered choices, and resolve only supported required fields.
- Required parent with no supported entry, missing required inner fact, or no matching option: keep the group/question unresolved for review; neither model guesses.
- Missing parent requiredness in an old scan or a changed live parent marker: require a new scan or review rather than assuming optional.

---

### Task 1: Capture and compare the parent marker

**Files:** `src/oracle/scan-phase.mjs`, `src/oracle/form-match.mjs`, `test/oracle-scan-phase.test.ts`, `test/form-match.test.ts`.

**Interface:** Add `parentRequired: true | false | null` to `RepeatableGroup`. Read it from the nearest `.apply-flow-block` heading's `apply-flow-block__title--required` class; return `null` when that block or heading cannot be identified. Keep `subFields[].required` unchanged.

- [ ] Add synthetic scanner tests for required Work/Education, optional License/Language, and an unidentified parent.
- [ ] Run the focused scanner test and confirm the new assertions fail.
- [ ] Capture the marker when extracting repeatable groups. Keep the same extraction for inline Links, with `null` if no matching block exists.
- [ ] Add a form-match test proving a changed parent marker is a structural mismatch; implement the comparison without weakening subfield matching.
- [ ] Run `node --test test/oracle-scan-phase.test.ts test/form-match.test.ts` or the repository's focused test command and confirm green.

### Task 2: Gate and populate required repeatables

**Files:** `src/resolution/deterministic-mapper.mjs`, `src/resolution/ai-resolver.mjs`, `test/resolution/deterministic-mapper.test.ts`, `test/resolution/ai-resolver.test.ts`.

**Interface:** For nonexception groups, require `parentRequired === true`, then consider only `subField.required === true`. Build one entry per explicit structured candidate item, with a stable `entryKey` and `entryContext`. Use `candidate.certifications` and explicit license facts for License/Certificate, `candidate.skills` for Skill, and only an explicit language source for Language. Do not derive language ability from resume prose or location.

- [ ] Add failing synthetic tests for optional parent, required parent, missing/unknown parent, supported certificate and skill entries, no entry facts, required/optional inner fields, multiple entries, and choice mismatch.
- [ ] Implement the parent gate and candidate-backed entry mapping. If a required group has no supported item, surface its required field/group as unresolved for review without fabricating an entry.
- [ ] Include structured certifications in the AI candidate summary. Keep question options and entry context in both model prompts and existing answer validation.
- [ ] Verify Experience, Education, and Links still populate as before, even where their parent is optional or unknown.
- [ ] Run focused resolution tests and confirm green.

### Task 3: Pipeline, docs, and live verification

**Files:** `test/resolution/resolve-pipeline.test.ts`, `docs/ANSWER_RESOLUTION.md`, `tasks/005-answer-resolution-pipeline.md`, `STATE.md`.

- [ ] Add a pipeline test showing a required nonexception group's unresolved field reaches bank → Haiku → Sonnet with options and entry context, and an optional group's field reaches none of them.
- [ ] Document parent/inner gating, the three exceptions, no-guess handling for absent entries, and old-scan refresh behavior.
- [ ] Run focused scanner, matching, and resolution tests; then run the repository verification gate.
- [ ] With owner authorization for a live rescan, refresh job 44869's scan, visually compare parent flags and inner requirements, and run Resolve for its existing client pairs with `--force`. Report only safe counts and whether unresolved fields are base fields or repeatable children. Do not fill or submit.

**Pause/rollback:** If Oracle exposes no reliable parent marker on another form variant, keep `parentRequired=null` and stop that group's automatic resolution for review. Reverting the code and restoring the prior reviewed scan restores the prior resolver behavior; no database migration is involved.
