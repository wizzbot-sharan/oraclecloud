Status: DRAFT

# File Locator Disambiguation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resolve ambiguous `[name="attachment-upload"]` file inputs (`Upload Resume` vs `Upload Cover Letter`) uniquely in `resolveControlLocator`.

**Architecture:** In `resolveControlLocator` (`src/oracle/fill-controls.mjs`), when `field.type === 'file'` and the scanned selector matches multiple `<input type="file">` elements, narrow by `field.label` against each input's nearest `.file-form-element, .input-row, form-element` / parent container text first, falling back to `[id=${JSON.stringify(field.id)}]` when unique.

**Tech Stack:** Node.js >=24 (ESM), Playwright, TypeScript JSDoc check (`tsc --noEmit`), Vitest, ESLint.

**Spec:** Live `job_414` dry-run capture (`a2c55af6-5b8a-47d0-8f1e-2fc88587cfe7.png`) and `job_414-form-map.json` (`s1:f24` `Upload Resume`, `s1:f25` `Upload Cover Letter`) on 2026-12-01; project rules in `AGENTS.md` and `docs/TESTING.md`.

## Global Constraints

- Keep `Status: DRAFT` at the top of all new and modified source, test, and plan files (`node scripts/check-docs.mjs` & `node scripts/check-tracked.mjs` must pass).
- Never store real client PII, secrets, OTPs, or raw captures in repo files or tests (`secretlint "**/*"` must pass).
- Zero `eslint .` or `tsc --noEmit` errors and all `vitest run` suites passing (`corepack pnpm verify`).

## Review Focus

- **Shared `name="attachment-upload"` across Resume and Cover Letter:** `resolveControlLocator` must pick `Upload Resume` (`attachment-upload-4`) and not `Upload Cover Letter` (`attachment-upload-5`) when both exist on the page.
- **Dynamic Oracle IDs:** Label-container narrowing must work even if Oracle changes `id="attachment-upload-4"` to another numeric suffix across tenants.
- **Fallback to `field.id` when label is absent:** If two file inputs share `name="attachment-upload"` without distinct container labels, `[id=${JSON.stringify(field.id)}]` must disambiguate when unique.
- **Genuinely indistinguishable file inputs:** If neither label nor `field.id` yields a unique match, `resolveControlLocator` must still throw `fill_locator_ambiguous`.

---

### Task 1: Disambiguate `file` Inputs in `resolveControlLocator`

**Files:**
- Modify: `src/oracle/fill-controls.mjs:337-371`
- Test: `test/fill-controls.test.ts`

**Interfaces:**
- Produces: `resolveControlLocator(page, field, options)` returns `{ control, selector, directCheckbox }` with `control.count() === 1` for `Upload Resume` alongside `Upload Cover Letter`.

- [ ] **Step 1: Write the failing test in `test/fill-controls.test.ts`**

Add a test with two `<input type="file" name="attachment-upload">` elements inside `.file-form-element` containers (`"Drop Resume Here or Upload Resume"` and `"Drop Cover Letter Here or Upload Cover Letter"`) verifying `fillControl` with `label: 'Upload Resume'` and `selector: '[name="attachment-upload"]'` uploads to the resume input only, and leaves the cover letter input empty.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/fill-controls.test.ts`
Expected: FAIL (`fill_locator_ambiguous`).

- [ ] **Step 3: Implement `file` narrowing in `resolveControlLocator` (`src/oracle/fill-controls.mjs`)**

When `field.type === 'file'` and `await control.count() > 1`:
1. If `field.label` is non-empty, inspect each matched input's nearest `.file-form-element, .input-row, form-element` (or `parentElement`) text; if exactly one input's container text includes `field.label.trim().toLowerCase()`, set `control = control.nth(matchedIndex)`.
2. Otherwise, if `field.id` is non-empty, check `root.locator(\`[id=${JSON.stringify(field.id)}]\`)`; if `count() === 1`, set `control` to that locator.

- [ ] **Step 4: Run full verification suite**

Run: `corepack pnpm verify`
Expected: `eslint .`, `tsc --noEmit`, all `vitest run` tests, `secretlint "**/*"`, `check-docs.mjs`, and `check-tracked.mjs` exit 0.

- [ ] **Step 5: Commit**

```bash
git add src/oracle/fill-controls.mjs test/fill-controls.test.ts
git commit -m "fix(oracle): disambiguate shared attachment-upload file inputs by label and id"
```
