Status: DRAFT

# Resume Parser Port and Strict CLI Lookup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port the Claude PDF resume parser CLI (`parse:resumes`) wired to `public.client_onboarding_details` and `public.resume_parsed`, and remove silent fallback users/URLs from `resolve-cli.mjs`, `oracle-scan-cli.mjs`, and `capture-posting.mjs`.

**Architecture:** Extract the self-contained PDF-to-JSON parsing and Postgres `resume_parsed` upsert helpers into `src/clients/resume-parser.mjs` so they are unit-testable without live network or DB calls, then build `scripts/parse-resumes.mjs` on top of them supporting `--client`, `--file`, `--unparsed`, `--all`, `--dry-run`, and `--model`. Update `resolve-cli.mjs` to query `LOWER(applywizz_id)` and fail explicitly when candidate data is missing (unless `--offline`), and remove hardcoded fallback URLs from `oracle-scan-cli.mjs` and `capture-posting.mjs`.

**Tech Stack:** Node.js >=24, ESM (`.mjs`), `pdf-parse`, `pg` (loaded via `createRequire`), Vitest, TypeScript (`tsc --noEmit` via JSDoc), ESLint, Secretlint.

**Spec:** Owner request on 2026-11-30 to port `/Users/sharan/Desktop/oracle/scripts/parse-resumes.js` and eliminate silent hardcoded fallbacks discovered on `AWL-30979` / `job_414`.

## Global Constraints

- Node.js `>=24`, `corepack pnpm` (`pnpm@12.21.0`), ESM `.mjs` source files with JSDoc types.
- `corepack pnpm verify` (`eslint .`, `tsc --noEmit`, `vitest run`, `secretlint "**/*"`, `node scripts/check-docs.mjs`, `node scripts/check-tracked.mjs`) must pass.
- Never place real secrets, client records, OTPs, or raw artifacts in the repo, test fixtures, or logs (`AGENTS.md`).
- Use Node 24's built-in `process.loadEnvFile('.env')` (no `dotenv` package).
- Add `pdf-parse` cleanly via `corepack pnpm add pdf-parse` so `pnpm-lock.yaml` stays frozen-install compatible.

## Review Focus

- `parseClaudeJson` with markdown code fences, leading prose, or truncated JSON near token limit: must salvage valid JSON or return `null` without throwing.
- `parse:resumes --unparsed`: must skip `applywizz_id`s already present in `public.resume_parsed` (case-insensitively) and only process clients with a valid `resume_url` (or `--file`).
- `parse:resumes --dry-run`: must parse and log summary without executing `INSERT ... ON CONFLICT` on `public.resume_parsed`.
- `resolve-cli.mjs` with lowercase `awl-30979` or missing `resume_parsed`: must match `AWL-30979` case-insensitively and throw `missing_resume_parsed: <id>` (never falling back to `mockSyntheticCandidateData` unless `--offline` is passed).
- `oracle-scan-cli.mjs` without `--url` or `--job-key`: must throw a usage error instead of scanning the hardcoded `egup` URL.

---

### Task 1: Add `pdf-parse` and create `src/clients/resume-parser.mjs`

**Files:**
- Modify: `package.json`, `pnpm-lock.yaml`
- Create: `src/clients/resume-parser.mjs`
- Test: `test/clients/resume-parser.test.ts`

**Interfaces:**
- Consumes: PDF `Buffer` / `Uint8Array`, `ANTHROPIC_API_KEY`, `pg` `Client`.
- Produces:
  - `extractTextFromPdf(buffer: Buffer | Uint8Array) -> Promise<string>`
  - `parseClaudeJson(rawText: string) -> Record<string, any> | null`
  - `buildParserPrompt(rawResumeText: string, clientHint?: { full_name?: string }) -> string`
  - `parseResumeWithClaude(rawResumeText: string, options: { apiKey: string, model?: string, clientHint?: { full_name?: string }, fetchImpl?: typeof fetch }) -> Promise<Record<string, any>>`
  - `upsertResumeParsed(dbClient: any, applywizzId: string, parsed: Record<string, any>, rawText: string) -> Promise<void>`

- [ ] **Step 1: Install `pdf-parse` and add `parse:resumes` script in `package.json`**

Run: `corepack pnpm add pdf-parse`
Add `"parse:resumes": "node scripts/parse-resumes.mjs"` to `package.json` `"scripts"`.

- [ ] **Step 2: Write failing tests in `test/clients/resume-parser.test.ts`**

Test:
1. `parseClaudeJson` parses fenced JSON, preamble + JSON, and truncated JSON.
2. `buildParserPrompt` includes candidate name hint and schema instructions without leaking secrets.
3. `parseResumeWithClaude` calls Anthropic Messages API with `thinking: { type: 'disabled' }` using a mocked `fetchImpl` and returns parsed JSON.
4. `upsertResumeParsed` issues `INSERT INTO public.resume_parsed ... ON CONFLICT (applywizz_id) DO UPDATE` with all 25 columns matching `public.resume_parsed`.

- [ ] **Step 3: Run test to verify it fails**

Run: `corepack pnpm test test/clients/resume-parser.test.ts`
Expected: FAIL because `src/clients/resume-parser.mjs` does not exist yet.

- [ ] **Step 4: Implement `src/clients/resume-parser.mjs`**

Port `extractTextFromPdf`, `parseClaudeJson`, `buildParserPrompt`, `callAnthropicWithRetry`, and `parseResumeWithClaude` from `/Users/sharan/Desktop/oracle/scripts/parse-resumes.js`, and implement `upsertResumeParsed(dbClient, applywizzId, parsed, rawText)` against `public.resume_parsed` (`applywizz_id`, `full_name`, `first_name`, `last_name`, `email`, `phone`, `city`, `state`, `country`, `current_title`, `years_of_experience`, `highest_education_level`, `linkedin_url`, `portfolio_url`, `professional_summary`, `domain_expertise`, `technical_skills`, `skills`, `work_experience`, `education`, `projects`, `certifications`, `raw_resume_text`, `parsed_at`, `updated_at`).

- [ ] **Step 5: Run test to verify it passes**

Run: `corepack pnpm test test/clients/resume-parser.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add package.json pnpm-lock.yaml src/clients/resume-parser.mjs test/clients/resume-parser.test.ts
git commit -m "feat(clients): add resume-parser module with pdf-parse and resume_parsed upsert"
```

---

### Task 2: Create `scripts/parse-resumes.mjs` CLI

**Files:**
- Create: `scripts/parse-resumes.mjs`
- Test: `test/clients/parse-resumes-cli.test.ts`

**Interfaces:**
- Consumes: `src/clients/resume-parser.mjs`, `public.client_onboarding_details`, `public.resume_parsed`, `ANTHROPIC_API_KEY`, `DATABASE_URL`.
- Produces: `parseCliArgs(args: string[])`, `selectTargets(options)`, and `main(args: string[])` supporting `--client <id>`, `--file <path> --client <id>`, `--unparsed`, `--all`, `--dry-run`, `--model <id>`.

- [ ] **Step 1: Write failing tests in `test/clients/parse-resumes-cli.test.ts`**

Test:
1. `parseCliArgs` parses `--client`, `--file`, `--model`, `--all`, `--dry-run`, and defaults to `unparsed: true` when no `--client`, `--file`, or `--all` is given.
2. `selectTargets` filters out existing `resume_parsed` IDs (case-insensitively) in `--unparsed` mode, includes all in `--all` mode, and targets a single case-insensitive ID in `--client` mode.
3. `main` in `--file <sample.pdf> --client AWL-TEST --dry-run` mode does not require `DATABASE_URL` and does not write to DB.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm test test/clients/parse-resumes-cli.test.ts`
Expected: FAIL because `scripts/parse-resumes.mjs` does not exist yet.

- [ ] **Step 3: Implement `scripts/parse-resumes.mjs`**

Load `.env` via `process.loadEnvFile('.env')`, query `public.client_onboarding_details` (`applywizz_id, full_name, resume_url`) and `public.resume_parsed` (`applywizz_id`), fetch `resume_url` PDFs (HTTPS only) or read `--file`, call `extractTextFromPdf` + `parseResumeWithClaude`, and call `upsertResumeParsed` unless `--dry-run` is set. Log safe metadata only (counts and `applywizz_id`, never PII/secrets).

- [ ] **Step 4: Run test to verify it passes**

Run: `corepack pnpm test test/clients/parse-resumes-cli.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/parse-resumes.mjs test/clients/parse-resumes-cli.test.ts
git commit -m "feat(cli): add parse-resumes CLI supporting client, file, unparsed, all, and dry-run"
```

---

### Task 3: Remove silent fallbacks in `resolve-cli.mjs`, `oracle-scan-cli.mjs`, and `capture-posting.mjs`

**Files:**
- Modify: `scripts/resolve-cli.mjs:58-84,103,131-147`
- Modify: `scripts/oracle-scan-cli.mjs:38-60`
- Modify: `scripts/capture-posting.mjs:19-24`
- Test: `test/resolution/resolve-cli.test.ts`

**Interfaces:**
- Consumes: CLI `args`, `DATABASE_URL`.
- Produces:
  - `resolve-cli.mjs`: uses `LOWER(applywizz_id) = LOWER($1)`; only uses `mockSyntheticCandidateData` when `--offline` is explicitly passed; throws `missing_database_url`, `candidate_not_found`, `missing_resume_parsed`, or `missing_client_onboarding` instead of falling back.
  - `oracle-scan-cli.mjs`: `resolveTarget(args)` throws `usage_url_or_job_key_required` when neither `--url` nor `--job-key` is provided.
  - `capture-posting.mjs`: `getTargetUrl(args)` throws `usage_url_required` when `--url` is omitted.

- [ ] **Step 1: Write failing tests in `test/resolution/resolve-cli.test.ts`**

Add tests verifying:
1. `resolve-cli.mjs` throws `missing_database_url` when `DATABASE_URL` is unset and `--offline` is not passed.
2. `resolve-cli.mjs` throws `missing_resume_parsed` (or `candidate_not_found`) when DB lookup returns no `resume_parsed` row (using an injected/mocked DB loader or helper).
3. `oracle-scan-cli.mjs` `resolveTarget([])` rejects with `usage_url_or_job_key_required`.

- [ ] **Step 2: Run test to verify it fails**

Run: `corepack pnpm test test/resolution/resolve-cli.test.ts`
Expected: FAIL because `resolve-cli.mjs` currently enters offline mode when `DATABASE_URL` is unset and `oracle-scan-cli.mjs` falls back to the hardcoded `egup` URL.

- [ ] **Step 3: Update `scripts/resolve-cli.mjs`, `scripts/oracle-scan-cli.mjs`, and `scripts/capture-posting.mjs`**

1. In `scripts/resolve-cli.mjs`: change `isOffline = args.includes('--offline')`; use `LOWER(applywizz_id) = LOWER($1)` in `loadDataFromDb`; if `!isOffline`, throw `candidate_not_found` / `missing_resume_parsed` / `missing_client_onboarding` (closing `dbClient` in `finally` or before throwing).
2. In `scripts/oracle-scan-cli.mjs`: export `resolveTarget` and throw `new Error('usage_url_or_job_key_required')` instead of returning the `egup` URL.
3. In `scripts/capture-posting.mjs`: throw `new Error('usage_url_required')` instead of returning the `iayzqy` URL.

- [ ] **Step 4: Run tests and full verification suite**

Run: `corepack pnpm verify`
Expected: PASS — all tests, lint, typecheck, secretlint, doc checks, and tracked-path checks pass.

- [ ] **Step 5: Commit**

```bash
git add scripts/resolve-cli.mjs scripts/oracle-scan-cli.mjs scripts/capture-posting.mjs test/resolution/resolve-cli.test.ts
git commit -m "fix(cli): fail explicitly instead of falling back to hardcoded users or URLs"
```

---

## Self-Review

1. **Spec coverage:** Porting `parse-resumes.js` with all 5 CLI flags (`--client`, `--file`, `--unparsed`, `--all`, `--dry-run`) and `public.resume_parsed` upsert -> Tasks 1 & 2. Removing hardcoded fallbacks + case-insensitive `applywizz_id` -> Task 3.
2. **Step scan:** Every step specifies exact files, signatures, test assertions, and commands.
3. **Type consistency:** `extractTextFromPdf`, `parseClaudeJson`, `buildParserPrompt`, `parseResumeWithClaude`, `upsertResumeParsed`, and `resolveTarget` match across tasks.
4. **Review Focus:** All 5 edge cases have explicit tests across Tasks 1–3.
5. **Proportion:** Clean 3-task plan without duplicating full implementation bodies.
