Status: DRAFT

# Education Date Derivation & Required Repeatable Fields Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Surface all unresolved required repeatable sub-fields in Experience and Education, and derive missing Education `End Date` month (`08`) and `Start Date` (`endYear - 2` for Master's, `endYear - 4` for Bachelor's, month `08`) when the resume only provides an Education end year.

**Architecture:** `formatDateParts` in `src/resolution/deterministic-mapper.mjs` accepts an optional `defaultMonth` parameter (defaulting to `'01'` globally and `'08'` for Education). `resolveEducationDates(item, subField)` derives missing `startDate` from known `endDate` year + degree level (`-2` years for Master's, `-4` years for Bachelor's) with month `'08'`. The Experience and Education repeatable loops push any `null`/`undefined` value whose `subField.required` is `true` into `unresolvedQuestions`.

**Tech Stack:** Node.js ESM (`mjs`), TypeScript JSDoc check (`tsc --noEmit`), ESLint, Vitest.

**Spec:** Owner rule (2026-12-02) + `AGENTS.md` project boundaries.

## Global Constraints

- Mark authored files `Status: DRAFT`.
- Never place real secrets, client records, OTPs, or raw HTML/artifacts in repo files, tests, or logs.
- All changes must pass `corepack pnpm verify` (`eslint .`, `tsc --noEmit`, `vitest run`, `secretlint "**/*"`, `node scripts/check-docs.mjs`, `node scripts/check-tracked.mjs`).
- Keep existing `formatDateParts(rawDate, parts)` callers backward-compatible.

## Review Focus

- **Year-only Education End Date (`"2022"`):** Must resolve to `{ month: '08', year: '2022' }` (not `'01'`).
- **Missing Start Date for Master's degree with known End Date (`"2022"` or `"May 2022"`):** Must derive `startYear = 2020`, `month = '08'`.
- **Missing Start Date for Bachelor's degree with known End Date (`"2020"`):** Must derive `startYear = 2016`, `month = '08'`.
- **Explicit Start Date present on resume (`"2018-09"`):** Must preserve `"2018-09"` rather than overwriting with derived `endYear - 2`/`-4`.
- **Required non-select repeatable sub-field with `null` value (e.g. unknown degree + missing Start Date, or missing Experience Start Date):** Must appear in `unresolvedQuestions` with `entryKey` instead of being silently dropped.

---

### Task 1: Education Date Derivation & Required Repeatable Unresolved Detection in `src/resolution/deterministic-mapper.mjs`

**Files:**
- Modify: `src/resolution/deterministic-mapper.mjs:165-250`, `src/resolution/deterministic-mapper.mjs:445-472`
- Test: `test/resolution/deterministic-mapper.test.ts`

**Interfaces:**
- Consumes: `candidate.education` items (`{ entryKey, school, degree, major, startDate, endDate }`) and `candidate.workExperience` items
- Produces: `formatDateParts(rawDate: any, parts: any, defaultMonth?: string): Record<string, string> | null` and `deriveEducationStartDate(item: any): string | null`

- [ ] **Step 1: Write the failing tests in `test/resolution/deterministic-mapper.test.ts`**

Add tests in `test/resolution/deterministic-mapper.test.ts` verifying:
1. Education with `endDate: '2022'`, `startDate: null`, `degree: "Master of Science"` resolves required `End Date` to `{ month: '08', year: '2022' }` and required `Start Date` to `{ month: '08', year: '2020' }`.
2. Education with `endDate: '2019'`, `startDate: null`, `degree: "Bachelor of Technology"` resolves required `Start Date` to `{ month: '08', year: '2015' }` and `End Date` to `{ month: '08', year: '2019' }`.
3. Education with explicit `startDate: '2017-09'` preserves `{ month: '09', year: '2017' }`.
4. Required Education `Start Date` with unknown degree (`"Diploma"`) and missing `startDate`, plus required Experience `Start Date` with missing `startDate`, are both pushed to `unresolvedQuestions` with `entryKey`.

```ts
  it('derives Education Start/End dates with month 08 for Master (-2y) and Bachelor (-4y) when only end year is known', () => {
    const eduSection = {
      key: 's1',
      sectionTitle: 'Education',
      fields: [],
      conditionalBranches: [],
      repeatableGroups: [{
        key: 's1:r1',
        triggerButtonText: 'Add Education',
        context: { heading: 'Education' },
        subFields: [
          { key: 's1:r1:f1', label: 'School *', type: 'text', required: true },
          { key: 's1:r1:f2', label: 'Start Date *', type: 'datepicker', required: true, parts: [{ part: 'month' }, { part: 'year' }] },
          { key: 's1:r1:f3', label: 'End Date *', type: 'datepicker', required: true, parts: [{ part: 'month' }, { part: 'year' }] }
        ]
      }]
    };
    const candidate = {
      ...baseCandidate,
      education: [
        { entryKey: 'edu-1', school: 'State Univ', degree: 'Master of Science', major: 'CS', startDate: null, endDate: '2022' },
        { entryKey: 'edu-2', school: 'Tech Inst', degree: 'Bachelor of Technology', major: 'CS', startDate: null, endDate: '2019' },
        { entryKey: 'edu-3', school: 'Other Inst', degree: 'Master of Arts', major: 'Math', startDate: '2017-09', endDate: '2019-05' }
      ]
    };
    const out = mapDeterministicAnswers({ sections: [eduSection] }, candidate);
    expect(out.resolvedAnswers.find(a => a.entryKey === 'edu-1' && a.questionKey === 's1:r1:f2')?.value).toEqual({ month: '08', year: '2020' });
    expect(out.resolvedAnswers.find(a => a.entryKey === 'edu-1' && a.questionKey === 's1:r1:f3')?.value).toEqual({ month: '08', year: '2022' });
    expect(out.resolvedAnswers.find(a => a.entryKey === 'edu-2' && a.questionKey === 's1:r1:f2')?.value).toEqual({ month: '08', year: '2015' });
    expect(out.resolvedAnswers.find(a => a.entryKey === 'edu-3' && a.questionKey === 's1:r1:f2')?.value).toEqual({ month: '09', year: '2017' });
  });

  it('surfaces missing required non-select Experience and Education sub-fields in unresolvedQuestions', () => {
    const sections = [{
      key: 's1',
      sectionTitle: 'Background',
      fields: [],
      conditionalBranches: [],
      repeatableGroups: [
        {
          key: 's1:r1',
          triggerButtonText: 'Add Education',
          context: { heading: 'Education' },
          subFields: [{ key: 's1:r1:f1', label: 'Start Date *', type: 'datepicker', required: true, parts: [{ part: 'month' }, { part: 'year' }] }]
        },
        {
          key: 's1:r2',
          triggerButtonText: 'Add Experience',
          context: { heading: 'Work Experience' },
          subFields: [{ key: 's1:r2:f1', label: 'Start Date *', type: 'datepicker', required: true, parts: [{ part: 'month' }, { part: 'year' }] }]
        }
      ]
    }];
    const candidate = {
      ...baseCandidate,
      education: [{ entryKey: 'edu-1', school: 'College', degree: 'Diploma', major: 'IT', startDate: null, endDate: '2020' }],
      workExperience: [{ entryKey: 'exp-1', employer: 'Acme', title: 'Dev', startDate: null, endDate: '2023-01' }]
    };
    const out = mapDeterministicAnswers({ sections }, candidate);
    expect(out.unresolvedQuestions.map(q => ({ key: q.key, entryKey: q.entryKey }))).toEqual([
      { key: 's1:r1:f1', entryKey: 'edu-1' },
      { key: 's1:r2:f1', entryKey: 'exp-1' }
    ]);
  });
```

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm vitest run test/resolution/deterministic-mapper.test.ts`
Expected: FAIL on both new tests.

- [ ] **Step 3: Implement `formatDateParts(..., defaultMonth)` and `deriveEducationStartDate(item)` and update repeatable unresolved checks in `src/resolution/deterministic-mapper.mjs`**

1. Add `defaultMonth = '01'` parameter to `formatDateParts(rawDate, parts, defaultMonth = '01')` and use `defaultMonth` when `isoMatch[2]` is absent (`year = isoMatch[1]`, e.g. `"2022"`).
2. Add `deriveEducationStartDate(item)`:
   - If `item.startDate` is present and valid, return `item.startDate`.
   - Extract 4-digit `endYear` from `item.endDate` via `formatDateParts(item.endDate, [{ part: 'year' }], '08')?.year`. If missing, return `null`.
   - Match `item.degree`:
     - Master's (`/\bmaster\b|\bm\.?s\.?\b|\bm\.?tech\b|\bmba\b|\bm\.?eng\b|\bm\.?a\.?\b/i`): return `${Number(endYear) - 2}-08-01`.
     - Bachelor's (`/\bbachelor\b|\bb\.?s\.?\b|\bb\.?tech\b|\bb\.?e\.?\b|\bb\.?eng\b|\bb\.?a\.?\b/i`): return `${Number(endYear) - 4}-08-01`.
     - Otherwise return `null`.
3. In `resolveRepeatableSubField(kind, subField, item)`:
   - Set `defaultMonth = kind === 'education' ? '08' : '01'`.
   - For `start date` (`subField.type === 'datepicker'`): use `kind === 'education' ? deriveEducationStartDate(item) : item.startDate` and pass `defaultMonth`.
   - For `end date` / `graduation date` (`subField.type === 'datepicker'`): pass `defaultMonth`.
4. In both Experience and Education repeatable loops (`lines 453` and `465`): change `else if (isRequiredTruncatedSelect(subField))` to `else if (isRequiredTruncatedSelect(subField) || subField.required)`.

- [ ] **Step 4: Run `test/resolution/deterministic-mapper.test.ts`**

Run: `corepack pnpm vitest run test/resolution/deterministic-mapper.test.ts`
Expected: PASS (all tests in `test/resolution/deterministic-mapper.test.ts`).

---

### Task 2: Full Verification Suite

**Files:**
- Verify: entire repository

- [ ] **Step 1: Run `corepack pnpm verify` (`BypassSandbox: true` for `test/viewer.test.ts`)**

Run: `corepack pnpm verify`
Expected: Exit code `0`; all 21 test files pass with `eslint`, `tsc`, `secretlint`, `check-docs`, and `check-tracked` clean.
