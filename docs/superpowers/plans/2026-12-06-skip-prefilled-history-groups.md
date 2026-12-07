Status: DRAFT

# Skip Prefilled Experience and Education Groups Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task by task. Steps use checkbox syntax for tracking.

**Goal:** During a fill, never add Experience entries when Experience already has a visible tile, and never add Education entries when Education already has a visible tile.

**Architecture:** Check each history group's visible tiles once, before opening or writing any repeatable form. If a group has at least one tile, skip all approved entries for that group and record them as skipped; continue filling unrelated fields and groups. If the group starts empty, retain the existing multi-entry fill behavior.

**Tech Stack:** Node ESM, Playwright, Vitest.

**Spec:** Owner direction in chat, 2026-12-06; `docs/TESTING.md` review gates; Task 004.

**Approval:** Owner approved implementation in chat on 2026-12-06. Live retry remains pending separate review.

## Global Constraints

- Apply the tile gate to Experience and Education independently, including when both triggers share one parent block. A tile in one group must not suppress the other.
- Detect a visible tile by DOM presence, even when its text does not match a resume item. Do not classify an existing tile as an answer the filler supplied.
- Decide whether the group was prefilled before the run adds its first tile. An initially empty group may receive all its approved entries in that run.
- Skipped group answers belong in `skippedKeys`, not `filledKeys` or `prefilledKeys`; retain safe counts in the existing report and pipeline event. No answer values or card text enter logs.
- Links, License/Certificate, Skill, Language, base fields, and conditional fields retain their current behavior.
- Do not retry the affected `job_441` draft until the owner visually reviews its capture and Oracle state. Keep `DRY_FILL=true`; no submit or database migration is part of this plan.

## Review Focus

- Three existing Experience tiles with nonmatching text: zero Add Experience clicks and all approved Experience answers skipped.
- One existing Education tile: zero Add Education clicks and all approved Education answers skipped.
- Experience present and Education empty in a shared block: only Education entries are added.
- Both groups empty at entry: all planned entries can still be added.
- A visible tile without usable text still suppresses its own group; a hidden tile does not.

---

### Task 1: Detect the group's existing tile before writes

**Files:** `src/oracle/fill-phase.mjs`, `test/fill-phase.test.ts`.

- [x] Add synthetic fixtures for separate and shared Experience/Education blocks, including text that does not match any approved entry and a textless visible tile.
- [x] Run `corepack pnpm exec vitest run test/fill-phase.test.ts` and confirm the new assertions fail.
- [x] Add a group-scoped visible-tile check using the trigger's block and the tile's entity type. Do not use answer-text equivalence for this gate. Record the initial result for each group before any repeatable writes.
- [x] In the existing pending-entry partition, omit every approved entry for a gated history group. Keep them out of preflight and Add/Save actions. Preserve the current matching behavior for other repeatables.
- [x] Add the omitted answer keys to `skippedKeys`, leaving `filledKeys` and `prefilledKeys` unchanged for them. Update the existing test that currently expects a missing Experience entry to be added beside a prefilled tile.
- [x] Run the focused test again and confirm green.

### Task 2: Verify reporting and stop before a live retry

**Files:** `test/fill-phase.test.ts`.

- [x] Assert independent skip counts and zero Add clicks for mixed Experience/Education fixtures; existing base and Link tests continue to pass.
- [x] Run `corepack pnpm exec vitest run test/fill-phase.test.ts test/oracle-fill-cli.test.ts`, `corepack pnpm exec eslint src/oracle/fill-phase.mjs test/fill-phase.test.ts`, `corepack pnpm exec tsc --noEmit`, and `git diff --check`.
- [ ] Report the code/test outcome and the outstanding manual review of `job_441`'s partial draft. A later live dry run requires separate owner authorization and visual comparison of every capture; do not submit.

**Pause/rollback:** If Oracle's tile DOM cannot distinguish Experience from Education inside a shared block, stop rather than let one group suppress the other. Revert only this fill-phase change if synthetic or live review shows it misclassifies tiles.
