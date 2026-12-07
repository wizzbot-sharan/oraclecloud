Status: DRAFT

# Combined Resolver Rulebook, Conditional Re-Check, and Repeatable Parent Gate Plan

**Goal:** Combine [2026-12-06-required-repeatable-parent-gate.md](2026-12-06-required-repeatable-parent-gate.md) (Tasks 1–3) with the resolver fixes identified from live diagnostics: (1) computed total experience years, (2) a declarative Tier 1 rulebook for generic consent, attestation, initials, e-signature, drug/background, and military spouse defaults (onboarding always wins when present), (3) omitting `County *` from `unresolvedQuestions` when `Postal Code` or `City` + `State` is resolved, and (4) re-running Tier 1 → Tier 2 → Tier 3 on conditional `revealedFields` triggered by Tier 2 or Tier 3 answers.

**Tech stack:** Node ESM, Playwright, PostgreSQL, Anthropic Messages API, Vitest.

**Spec:** Owner `/grill-me` interview on 2026-12-07; [2026-12-06-required-repeatable-parent-gate.md](2026-12-06-required-repeatable-parent-gate.md); `docs/ANSWER_RESOLUTION.md`; Task 005.

**Approval:** Plan written for owner review on 2026-12-07. Implementation approval is pending.

## Confirmed Decisions

1. **Required Repeatable Parent Gate (Tasks 1–3):** Implement all 3 tasks from [2026-12-06-required-repeatable-parent-gate.md](2026-12-06-required-repeatable-parent-gate.md) (`parentRequired` capture in `scan-phase.mjs`, structural comparison in `form-match.mjs`, parent-gated non-exception repeatables in `deterministic-mapper.mjs` and `ai-resolver.mjs`, plus `job_44869` live rescan + `--force` resolve verification under `DRY_FILL=true`).
2. **`County *` Unresolved Gate:** Omit `County *` from `unresolvedQuestions` only when `Postal Code` or `City` + `State` is resolved in that section (so Oracle's address cascade can populate it during fill without falsely marking the pair `needs_review`).
3. **Computed Total Experience:** In `client-aggregator.mjs`, compute `computedExperienceYears` by merging/summing non-overlapping `workExperience` date intervals when `profile.experience` is blank, and resolve `Total Experience In Years` / `Total Years of Experience` in `field-rules.mjs` (onboarding `experience` takes precedence).
4. **Tier 1 Consent / Attestation / Default Rulebook (`field-rules.mjs`):**
   - **Precedence:** Explicit `client_onboarding_details` values always win when present.
   - **Initials attestation:** Text fields asking for initials representing electronic signature -> candidate initials (`firstName[0] + lastName[0]`).
   - **E-signature / truthfulness certification textboxes:** Text fields asking to certify/attest accuracy/completeness -> `candidate.identity.fullName`.
   - **Generic consent / accuracy / drug & background / application release choices (`radio`, `radio_pills`, `select`, `checkbox`):** Match affirmative option (`Yes`, `I agree...`, `true`) when onboarding is blank (while never auto-filling SSN digits, Driver's License, or company-specific employment history).
   - **Military Spouse / Domestic Partner (`select`):** When onboarding has no value, match `"No, ..."` (e.g. `"No, my spouse or domestic partner is not an Armed Forces service member"`) if offered, otherwise `"I do not wish to answer"` / decline option.
5. **Post-Tier-2/3 Conditional Branch Re-check:** When a conditional parent question resolves to its `triggerOption` in Tier 2 (Bank) or Tier 3 (Claude), run Tier 1 → Tier 2 → Tier 3 on the newly triggered `revealedFields`, and surface any still-unresolved required child fields in `unresolvedQuestions`.

## Proposed Change Set

| File | Exact Changes |
| --- | --- |
| `src/oracle/scan-phase.mjs` | Capture `parentRequired: true \| false \| null` on `RepeatableGroup` from `.apply-flow-block` / `.apply-flow-block__title--required` (Task 1). |
| `src/oracle/form-match.mjs` | Compare `parentRequired` in structural repeatable matching (Task 1). |
| `src/resolution/client-aggregator.mjs` | Add `initials` to `candidate.identity` and `computedExperienceYears` fallback from non-overlapping `workExperience` intervals. |
| `src/resolution/field-rules.mjs` | Add declarative rules for `Total Experience In Years`, initials attestation, e-signature/certification textboxes, generic accuracy/consent/drug-background defaults, and `Military Spouse/Domestic Partner` (only when onboarding facts are absent). |
| `src/resolution/deterministic-mapper.mjs` | 1. Gate non-exception repeatables (`License/Certificate`, `Skill`, `Language`, `Reference`) on `parentRequired === true` + `subField.required === true` using explicit candidate facts (Task 2).<br>2. Omit `County *` from `unresolvedQuestions` when `Postal Code` or `City` + `State` resolved in that section.<br>3. Export helper to evaluate newly triggered `conditionalBranches` after Tier 2 / Tier 3. |
| `src/resolution/ai-resolver.mjs` | Include `certifications` in `candidateSummary` and preserve options/entryContext for parent-gated repeatables (Task 2). |
| `src/resolution/resolve-pipeline.mjs` & `src/resolution/batch-resolver.mjs` | Re-run Tier 1 → Tier 2 → Tier 3 on `conditionalBranches` whose parent resolved to `triggerOption` in Tier 2 or Tier 3. |
| `test/oracle-scan-phase.test.ts`, `test/form-match.test.ts`, `test/resolution/*.test.ts` | Add focused synthetic tests for every rule, `County *` omission, `parentRequired` gating, and post-Tier-2/3 conditional branching. |
| `docs/ANSWER_RESOLUTION.md`, `tasks/005-answer-resolution-pipeline.md`, `STATE.md` | Document parent gating, rulebook defaults, `County *` cascade rule, and handoff updates (Task 3). |

## Verification & Rollback

- **Automated checks:** Focused scanner, form-match, and resolution tests (`vitest`), followed by `corepack pnpm lint`, `corepack pnpm typecheck`, `corepack pnpm secrets`, and `corepack pnpm docs:check`.
- **Live check (owner-authorized):** Refresh `job_44869` scan (`DRY_FILL=true`) and run `resolve` with `--force` for its existing client pairs; report safe counts only.
- **Rollback:** Revert only this change set (`git checkout -- <files>`); no DB schema migration is involved.
