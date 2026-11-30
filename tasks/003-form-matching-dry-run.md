Status: DRAFT

# Task 003: Contextual form matching and synthetic dry-run fill

## Approved scope and result

The owner requested the three-step scan context, live matching, and synthetic dry-run fill plan on 2026-11-23, and selected synthetic dry run before any live Oracle fill. The implementation follows [design](../docs/FORM_MATCHING_DESIGN.md), [plan](../docs/superpowers/plans/2026-11-23-form-matching.md), and [ADR-061](../docs/decisions/ADR-061-contextual-form-matching.md).

Version 2 scan maps now carry scan-local keys and section/nearest-heading context for fields, branches, and repeaters. The viewer shows repeater headings and keys and exposes field context in metadata. The pure matcher compares a reviewed map to a fresh live map by section, heading, question label, control type, required flag, choices, and repeater field schema; it never uses generated DOM ID or order to settle identity. It reports missing, changed, unexpected, ambiguous, and legacy-map issues.

`dryRunFillCurrentSection` rescans the active section, requires a complete unique match, and preflights approved answers and reopened repeater schemas before writing. It supports simple text-like fields and text-like fields inside a uniquely matched structured repeater with a dialog save control. Repeater entries use `entryKey`, separate from the question key. It rechecks the opened repeater schema before filling and scopes Add/save to that dialog. It does not click Next or Submit. No production resolver, database record, queue, real client answer, or live Oracle fill was added.

## Checks and limits

Synthetic fixtures cover changed IDs and order, same-label fields under different headings, duplicate generated names, an extra same-label live control, identical license repeaters that must pause, distinct license repeaters where only the intended one is filled, two visible form containers that must stop scanning, changed repeater schema before base writes, a page-global unrelated save button, changed control type/choices, legacy maps, and no Submit click. `corepack pnpm verify` is the gate; the final result is recorded below when run.

The previously saved Atlantic Health map is version 1 and remains viewable, but cannot authorize an automated fill. The CLI currently overwrites its map for a posting; `schemaVersion: 2` is a format marker, not durable scan history. A new selected URL and visual review are needed to validate whether real Oracle headings distinguish its first two license controls. Live conditional probing may leave Oracle storing a Yes/No answer even when a fill match fails. Dropdowns, dates, phone, checkboxes, radio, file, conditional-child writes, and full multi-page fill remain outside this synthetic adapter. The global submission gate remains closed.

## Handoff

- **Status:** IMPLEMENTED IN SYNTHETIC FIXTURES; LIVE CONTEXT VALIDATION PENDING.
- **Verification:** `corepack pnpm verify` passed on 2026-11-23: 51 tests across 7 files, ESLint, TypeScript, secret scan, document and path checks. A review found and tests reproduced two matching gaps (extra same-label live control and duplicate generated names) and two fill safety gaps (repeater recheck after a base write and page-global save selection); all four were corrected. Legacy-section and ambiguous-container guards were also added.
- **Next action:** Obtain a fresh selected Oracle posting URL, scan it with the version 2 engine, and compare each repeater heading and schema with the live form before extending the fill adapter.
