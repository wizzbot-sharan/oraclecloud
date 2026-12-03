Status: DRAFT

# Multi-Client Batch Resolution & DB-Backed Viewer Editing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable client-grouped cross-URL answer resolution persisted to `public.resolved_answers`, `--resolve` chaining on `scan`, and in-place editing/saving of resolved answer sets in the viewer with automatic `question_bank` updates.

**Architecture:** `sql/003_create_resolved_answers.sql` adds `public.resolved_answers` keyed on `(job_key, applywizz_id)`. `src/resolution/resolved-answers-store.mjs` manages DB upserts, in-place edits, `unresolved_questions` recomputation, and manual `question_bank` upserts (`saveBankUpserts`). `src/resolution/batch-resolver.mjs` loads candidate data once per client, runs Tier 1+2 locally across all linked `form_templates`, deduplicates and chunks Tier 3 questions (`35` per Claude call, `>= 0.70` gate), and writes `resolved_answers`. `scripts/resolve-cli.mjs`, `scripts/oracle-scan-cli.mjs`, `scripts/serve-viewer.mjs`, and `tools/form-viewer/index.html` wire the CLI modes, `--resolve` chaining, and DB-first viewer editing.

**Tech Stack:** Node.js ESM (`mjs`), PostgreSQL (`pg.Pool`), Anthropic Messages API (`ai-resolver.mjs`), Node `http`, vanilla HTML/JS (`tools/form-viewer/index.html`), Vitest, TypeScript JSDoc check (`tsc --noEmit`), ESLint.

**Spec:** Owner decisions from `/grill-me` session (2026-12-02) + `AGENTS.md` + `docs/ANSWER_RESOLUTION.md` + `docs/decisions/ADR-047-owner-applied-versioned-sql.md`.

## Global Constraints

- Mark authored files `Status: DRAFT` at the start in a syntax-valid place.
- Owner applies `sql/003_create_resolved_answers.sql` manually before DB-backed resolution runs ([ADR-047](../../decisions/ADR-047-owner-applied-versioned-sql.md)).
- Never place real secrets, client records, OTPs, or raw captures in repo files, tests, or logs.
- Preserve backward compatibility for single-client `resolve --client <id> --url <url>` and offline `test/viewer.test.ts` / `test/oracle-fill-cli.test.ts`.
- All changes must pass `corepack pnpm verify` (`eslint .`, `tsc --noEmit`, `vitest run`, `secretlint "**/*"`, `node scripts/check-docs.mjs`, `node scripts/check-tracked.mjs`).

## Review Focus

- **Cross-URL duplicate questions with different `options[]`:** Deduplication key must include normalized label + `type` + `multiple` + serialized `options[]` so two forms with different dropdown choices are never merged into one Claude answer.
- **More than 35 unique Tier 3 questions for one client:** `batch-resolver.mjs` must chunk into sequential batches of `<= 35` questions so Claude never truncates JSON within `max_tokens: 4096`.
- **Editing a resolved answer set in the viewer:** Saving must update the *same* `resolved_answers` row in place, recompute `unresolved_questions` (preserving any still-missing required fields), flip `status` to `'ready'` only when `unresolved_questions` is empty, and upsert only changed/newly-answered non-repeatable fields into `question_bank` (`source = 'manual'`, `confidence = 1.0`).
- **Stale `scan_digest` after a re-scan:** If `form_templates.scan_metadata` changes, `getResolvedAnswerSet` must flag `stale: true` rather than silently applying old answers to a changed form.
- **One candidate missing `resume_parsed` or `client_onboarding_details` in a multi-client batch:** Log and record the per-client failure cleanly without aborting other clients in the batch.

---

### Task 1: `public.resolved_answers` SQL Migration

**Files:**
- Create: `sql/003_create_resolved_answers.sql`

**Interfaces:**
- Produces: Table `public.resolved_answers` for Tasks 2, 3, and 5.

- [ ] **Step 1: Create `sql/003_create_resolved_answers.sql`**

Create `sql/003_create_resolved_answers.sql` starting with `-- Status: DRAFT` defining `public.resolved_answers`:
- `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
- `job_key TEXT NOT NULL`
- `applywizz_id TEXT NOT NULL`
- `template_id TEXT`
- `scan_digest TEXT NOT NULL`
- `answers JSONB NOT NULL DEFAULT '[]'::jsonb`
- `unresolved_questions JSONB NOT NULL DEFAULT '[]'::jsonb`
- `tier_summary JSONB NOT NULL DEFAULT '{}'::jsonb`
- `status TEXT NOT NULL` (`'ready' | 'needs_review' | 'filled' | 'blocked'`)
- `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- `UNIQUE (job_key, applywizz_id)`
- Indexes on `(status, updated_at DESC)` and `(applywizz_id)`.

- [ ] **Step 2: Run doc and secret checks**

Run: `node scripts/check-docs.mjs && corepack pnpm secrets`
Expected: PASS with 0 errors.

- [ ] **Step 3: Commit**

```bash
git add sql/003_create_resolved_answers.sql
git commit -m "chore: add resolved_answers SQL migration"
```

---

### Task 2: `resolved_answers` Store & In-Place Viewer Save Helpers

**Files:**
- Create: `src/resolution/resolved-answers-store.mjs`
- Test: `test/resolution/resolved-answers-store.test.ts`

**Interfaces:**
- Consumes: `saveBankUpserts` from `src/resolution/ai-resolver.mjs`.
- Produces in `src/resolution/resolved-answers-store.mjs`:
  - `computeScanDigest(scanMap: any) => string`
  - `upsertResolvedAnswers(dbClient, record: { jobKey: string, applywizzId: string, templateId?: string | null, scanDigest: string, answers: any[], unresolvedQuestions: any[], tierSummary: Record<string, number> }) => Promise<{ id: string, status: 'ready' | 'needs_review' }>`
  - `listResolvedAnswers(dbClient, filters?: { status?: string, applywizzId?: string, jobKey?: string, limit?: number }) => Promise<any[]>`
  - `getResolvedAnswerSet(dbClient, id: string) => Promise<{ record: any, scanMap: any, jobUrl: string | null, stale: boolean } | null>`
  - `updateResolvedAnswerSetInPlace(dbClient, { id: string, answers: any[] }) => Promise<{ record: any, bankUpsertsCount: number }>`

- [ ] **Step 1: Write failing tests in `test/resolution/resolved-answers-store.test.ts`**

Test:
- `computeScanDigest` produces a deterministic SHA-256 hex digest from `scanMap`.
- `upsertResolvedAnswers` sets `status = 'ready'` when `unresolvedQuestions` is empty and `'needs_review'` otherwise, issuing `INSERT ... ON CONFLICT (job_key, applywizz_id) DO UPDATE`.
- `getResolvedAnswerSet` joins `form_templates` and `jobs`, returning `stale: true` when `computeScanDigest(scanMap) !== row.scan_digest`.
- `updateResolvedAnswerSetInPlace` updates the same `resolved_answers` row in place, removes answered items from `unresolved_questions` (while keeping still-unanswered items), flips `status` to `'ready'` when none remain, and calls `saveBankUpserts` with `source: 'manual'` and `confidence: 1.0` **only** for changed/newly-answered non-repeatable fields.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm test test/resolution/resolved-answers-store.test.ts`
Expected: FAIL because `src/resolution/resolved-answers-store.mjs` does not exist.

- [ ] **Step 3: Implement `src/resolution/resolved-answers-store.mjs`**

Implement all 5 exported functions using parameterized SQL queries and `saveBankUpserts` from `src/resolution/ai-resolver.mjs`.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `corepack pnpm test test/resolution/resolved-answers-store.test.ts && corepack pnpm lint && corepack pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/resolution/resolved-answers-store.mjs test/resolution/resolved-answers-store.test.ts
git commit -m "feat: add resolved_answers DB store and in-place manual edit sync"
```

---

### Task 3: Client-Grouped Cross-URL Batch Resolver (`src/resolution/batch-resolver.mjs`)

**Files:**
- Create: `src/resolution/batch-resolver.mjs`
- Test: `test/resolution/batch-resolver.test.ts`

**Interfaces:**
- Consumes: `aggregateCandidate` (`src/resolution/client-aggregator.mjs`), `matchOracleLocation` (`src/resolution/location-matcher.mjs`), `mapDeterministicFacts` (`src/resolution/deterministic-mapper.mjs`), `matchQuestionBank` (`src/resolution/bank-matcher.mjs`), `resolveWithClaude`, `saveBankUpserts` (`src/resolution/ai-resolver.mjs`), `computeScanDigest`, `upsertResolvedAnswers` (`src/resolution/resolved-answers-store.mjs`), `parseJobKeyRange` (`src/jobs/job-sync.mjs`).
- Produces in `src/resolution/batch-resolver.mjs`:
  - `getLinkedPairsForResolution(dbClient, opts: { mode: 'job_key' | 'range' | 'client' | 'all_pending', jobKey?: string, range?: string, clientId?: string, force?: boolean }) => Promise<Array<{ applywizzId: string, jobKey: string, jobUrl: string, templateId: string | null, scanMap: any }>>`
  - `deduplicateTier3Questions(perJobUnresolved: Array<{ jobKey: string, question: any }>) => { uniqueQuestions: any[], keyMap: Map<string, Array<{ jobKey: string, questionKey: string, entryKey?: string }>> }`
  - `resolveClientBatch(params: { dbClient: any, applywizzId: string, jobItems: Array<{ jobKey: string, jobUrl: string, templateId?: string | null, scanMap: any }>, aiOptions?: any, chunkSize?: number }) => Promise<{ applywizzId: string, resolvedCount: number, claudeCalls: number, bankUpsertsCount: number, results: any[] }>`
  - `resolveLinkedBatch(params: { dbClient: any, pairs: any[], aiOptions?: any, chunkSize?: number }) => Promise<{ totalPairs: number, succeededClients: number, failedClients: Array<{ applywizzId: string, error: string }>, results: any[] }>`

- [ ] **Step 1: Write failing tests in `test/resolution/batch-resolver.test.ts`**

Test:
- `deduplicateTier3Questions` merges identical `(label, type, multiple, options)` across two `jobKey`s into 1 representative question, while keeping questions with different `options[]` separate.
- `resolveClientBatch` loads candidate data once, runs Tier 1+2 per `scanMap`, chunks `40` unique Tier 3 questions into `2` Claude calls (`chunkSize = 35`), maps answers back to all matching `(jobKey, questionKey)` pairs, calls `saveBankUpserts` once, and upserts each `(jobKey, applywizzId)` into `resolved_answers`.
- `resolveLinkedBatch` isolates a candidate missing `resume_parsed` into `failedClients` while still completing other clients in the batch.
- `getLinkedPairsForResolution` queries `public.oracle_jobs` + `public.jobs` + `public.form_templates` and excludes existing `resolved_answers` unless `force: true`.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm test test/resolution/batch-resolver.test.ts`
Expected: FAIL because `src/resolution/batch-resolver.mjs` does not exist.

- [ ] **Step 3: Implement `src/resolution/batch-resolver.mjs`**

Implement `getLinkedPairsForResolution`, `deduplicateTier3Questions`, `resolveClientBatch` (default `chunkSize = 35`), and `resolveLinkedBatch`.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `corepack pnpm test test/resolution/batch-resolver.test.ts && corepack pnpm lint && corepack pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/resolution/batch-resolver.mjs test/resolution/batch-resolver.test.ts
git commit -m "feat: add client-grouped cross-URL batch resolver with Tier 3 chunking"
```

---

### Task 4: Multi-Client `resolve` CLI & `scan --resolve` Chaining

**Files:**
- Modify: `scripts/resolve-cli.mjs`
- Modify: `scripts/oracle-scan-cli.mjs`
- Modify: `test/resolution/resolve-cli.test.ts`
- Modify: `test/oracle-scan-cli.test.ts`

**Interfaces:**
- Consumes: `getLinkedPairsForResolution`, `resolveLinkedBatch` from `src/resolution/batch-resolver.mjs`.
- Produces:
  - `parseResolveCliArgs(argv: string[])` in `scripts/resolve-cli.mjs` supporting `--client`, `--job-key`, `--range`, `--all-pending`, `--url`, `--force`, `--dry-run`, `--offline`.
  - `--resolve` flag in `parseScanCliArgs` (`scripts/oracle-scan-cli.mjs`) that feeds all `succeeded` `jobKey`s into `getLinkedPairsForResolution` + `resolveLinkedBatch` after `runScanQueue` finishes.

- [ ] **Step 1: Write failing tests in `test/resolution/resolve-cli.test.ts` and `test/oracle-scan-cli.test.ts`**

Add tests for:
- `parseResolveCliArgs(['--range', 'job_410..job_415', '--force'])`
- `parseResolveCliArgs(['--all-pending', '--dry-run'])`
- `parseResolveCliArgs(['--client', 'AWL-123', '--job-key', 'job_413'])`
- Preserving existing single-client `--client AWL-TEST-001 --url ... --offline` flow.
- `parseScanCliArgs(['--range', 'job_410..job_415', '--resolve'])` returning `resolve: true`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `corepack pnpm test test/resolution/resolve-cli.test.ts test/oracle-scan-cli.test.ts`
Expected: FAIL.

- [ ] **Step 3: Update `scripts/resolve-cli.mjs` and `scripts/oracle-scan-cli.mjs`**

- In `scripts/resolve-cli.mjs`: add `parseResolveCliArgs`; route single `--url` + `--client` (or `--offline`) through the existing single-run path, and route `--job-key`, `--range`, `--all-pending`, or `--client` (without `--url`) through `getLinkedPairsForResolution` + `resolveLinkedBatch` (supporting `--dry-run`).
- In `scripts/oracle-scan-cli.mjs`: parse `--resolve`; after `runScanQueue`, if `opts.resolve && pool` and at least 1 job succeeded, query `getLinkedPairsForResolution` for the succeeded `jobKey`s and execute `resolveLinkedBatch`.

- [ ] **Step 4: Run tests, lint, and typecheck**

Run: `corepack pnpm test test/resolution/resolve-cli.test.ts test/oracle-scan-cli.test.ts && corepack pnpm lint && corepack pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/resolve-cli.mjs scripts/oracle-scan-cli.mjs test/resolution/resolve-cli.test.ts test/oracle-scan-cli.test.ts
git commit -m "feat: add batch resolve CLI modes and scan --resolve chaining"
```

---

### Task 5: DB-First Viewer Integration & In-Place Editing

**Files:**
- Modify: `scripts/serve-viewer.mjs`
- Modify: `tools/form-viewer/index.html`
- Modify: `test/viewer.test.ts`
- Modify: `tasks/005-answer-resolution-pipeline.md` (handoff update)

**Interfaces:**
- Consumes: `listResolvedAnswers`, `getResolvedAnswerSet`, `updateResolvedAnswerSetInPlace` from `src/resolution/resolved-answers-store.mjs`.
- Produces in `scripts/serve-viewer.mjs`:
  - `GET /api/resolved-answers?status=&applywizzId=&jobKey=`
  - `GET /api/resolved-answers/:id`
  - `PUT /api/resolved-answers/:id` (same-origin loopback check + JSON body -> `updateResolvedAnswerSetInPlace`)
  - `GET /api/scans` reading from `public.form_templates` when `dbPool` / `DATABASE_URL` is configured, falling back to `.diagnostics/scans/` when absent.

- [ ] **Step 1: Write failing tests in `test/viewer.test.ts`**

Using an injected mock `dbPool` in `createViewerServer(root, { dbPool })`:
- `GET /api/resolved-answers?status=needs_review` returns DB rows.
- `GET /api/resolved-answers/:id` returns `{ record, scanMap, jobUrl, stale }`.
- `PUT /api/resolved-answers/:id` updates the same row in place and returns `{ record, bankUpsertsCount }` (rejecting foreign origins with `403`).
- Existing offline `test/viewer.test.ts` tests without `dbPool` continue to pass unchanged.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm test test/viewer.test.ts`
Expected: FAIL on the new DB-backed endpoint tests.

- [ ] **Step 3: Update `scripts/serve-viewer.mjs` and `tools/form-viewer/index.html`**

- Update `createViewerServer` in `scripts/serve-viewer.mjs` to support optional `dbPool` (auto-created from `DATABASE_URL` when running as CLI) for `/api/resolved-answers`, `/api/resolved-answers/:id`, and DB-first `/api/scans`.
- Update `tools/form-viewer/index.html` to show a **Resolved Answer Sets** selector (`needs_review` / `ready` / `all`), render the `scanMap` pre-populated with `record.answers`, badge any `unresolved_questions`, and make **Save** send `PUT /api/resolved-answers/:id` to update the same row in place (instead of treating loaded sets as read-only).

- [ ] **Step 4: Update `tasks/005-answer-resolution-pipeline.md` & run full checks**

Update `tasks/005-answer-resolution-pipeline.md` handoff and run:
Run: `corepack pnpm test test/resolution/ test/viewer.test.ts test/oracle-scan-cli.test.ts && corepack pnpm lint && corepack pnpm typecheck && corepack pnpm secrets && node scripts/check-docs.mjs && node scripts/check-tracked.mjs`
Expected: All PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/serve-viewer.mjs tools/form-viewer/index.html test/viewer.test.ts tasks/005-answer-resolution-pipeline.md
git commit -m "feat: add DB-backed resolved_answers viewer editing and question_bank sync"
```

---

## Self-Review

1. **Spec coverage:**
   - Client-grouped cross-URL resolution (`--job-key`, `--range`, `--client`, `--all-pending`) + `scan --resolve`: Tasks 3 & 4.
   - `resolved_answers` DB table + in-place update + manual `question_bank` upsert: Tasks 1 & 2.
   - Deduplicated & chunked Tier 3 (`35` questions/call, `>= 0.70` cutoff): Task 3.
   - DB-first viewer showing `resolved_answers`, highlighting `unresolved_questions`, and saving in place: Task 5.
2. **Type & name consistency:** `computeScanDigest`, `upsertResolvedAnswers`, `listResolvedAnswers`, `getResolvedAnswerSet`, `updateResolvedAnswerSetInPlace`, `getLinkedPairsForResolution`, `deduplicateTier3Questions`, `resolveClientBatch`, `resolveLinkedBatch`, `parseResolveCliArgs` match across all tasks.
3. **Review Focus coverage:** All 5 edge cases (options mismatch in deduplication, >35 Tier 3 chunking, in-place viewer edit + `status` flip + `question_bank` sync, stale `scan_digest`, isolated candidate failure) have explicit tests in Tasks 2, 3, and 5.
