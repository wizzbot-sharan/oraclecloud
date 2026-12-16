Status: DRAFT

# Milestone 2 Cleanup, Answer Resolution, and Railway Readiness Plan

**Goal:** Land the pending Task 008 dashboard work with a green verification gate, ship the required repeatable parent gate for answer resolution, and prepare the dashboard and Playwright runtime for Railway deployment.

**PR landing order and dependencies:**

1. **PR 1 (`pr-1-dashboard-doc-cleanup`):** Independent, branches from `main`. Touches `STATE.md`, `scripts/serve-viewer.mjs`, `src/dashboard/commands.mjs`, `tasks/008-dashboard-activity.md`, `test/dashboard-commands.test.ts`, `test/viewer.test.ts`, `tools/form-viewer/index.html`, and `.agents/skills/codebase-cleanup-refactor-clean/`.
2. **PR 2 (`pr-2-repeatable-parent-gate`):** Independent, branches from `main` (updates `STATE.md` after PR 1 merges). Touches `src/oracle/scan-phase.mjs`, `src/oracle/form-match.mjs`, `src/resolution/deterministic-mapper.mjs`, `src/resolution/ai-resolver.mjs`, `test/oracle-scan-phase.test.ts`, `test/form-match.test.ts`, `test/resolution/*.test.ts`, `docs/ANSWER_RESOLUTION.md`, `tasks/005-answer-resolution-pipeline.md`, and `STATE.md`.
3. **PR 3 (`pr-3-railway-runtime-prep`):** Depends on PR 1. Touches `scripts/serve-viewer.mjs`, `src/dashboard/commands.mjs`, `tools/form-viewer/index.html`, `package.json`, `.env.example`, `Dockerfile`, `test/viewer.test.ts`, `test/dashboard-commands.test.ts`, `docs/DEPLOYMENT.md`, and `STATE.md`.
4. **PR 4 (Railway deploy and smoke, external):** Depends on PR 3 merge and explicit owner deploy approval. No repo code edits; configures Railway service, volume, and environment variables.

---

## PR 1: Dashboard follow-up and doc gate cleanup

- [ ] **Depends on:** Current working tree on `main`.
- [ ] **Files:** `STATE.md`, `scripts/serve-viewer.mjs`, `src/dashboard/commands.mjs`, `tasks/008-dashboard-activity.md`, `test/dashboard-commands.test.ts`, `test/viewer.test.ts`, `tools/form-viewer/index.html`, and `.agents/skills/codebase-cleanup-refactor-clean/`.
- [ ] **Change:** Review and keep the 7 uncommitted Task 008 fixes (DB `SELECT 1` health check returning 503 when unavailable, strict safe error code regex, and persistent expanded run details across 5-second refreshes). Trim `STATE.md` to 60 lines or fewer. Remove the untracked `.agents/skills/codebase-cleanup-refactor-clean/` folder (recommended) or add `Status: DRAFT` headers if you want to keep it.
- [ ] **Result:** `corepack pnpm verify` passes with zero doc-check failures, and expanded run details stay open in the dashboard.
- [ ] **Verification:**
  - Unit: `corepack pnpm verify` (run `test/viewer.test.ts` with loopback socket access allowed).
  - Live: Start `corepack pnpm viewer` with `DRY_FILL=true`, open `http://127.0.0.1:3333`, verify `/api/health` returns `200`, expand a run in history across a 5-second poll, and run one command preview without starting a submission.
  - Perf: `GET /api/health` responds under 200 ms locally; fail if above 1000 ms.
- [ ] **Pause/rollback:** Revert uncommitted edits with `git checkout --` if a viewer regression appears.

---

## PR 2: Answer resolution repeatable parent gate

- [ ] **Depends on:** `main` (merge after PR 1 so `STATE.md` stays clean).
- [ ] **Files:** `src/oracle/scan-phase.mjs`, `src/oracle/form-match.mjs`, `src/resolution/deterministic-mapper.mjs`, `src/resolution/ai-resolver.mjs`, `test/oracle-scan-phase.test.ts`, `test/form-match.test.ts`, `test/resolution/deterministic-mapper.test.ts`, `test/resolution/ai-resolver.test.ts`, `test/resolution/resolve-pipeline.test.ts`, `docs/ANSWER_RESOLUTION.md`, `tasks/005-answer-resolution-pipeline.md`, and `STATE.md`.
- [ ] **Change:** Execute [the approved-format plan](docs/superpowers/plans/2026-12-06-required-repeatable-parent-gate.md). Capture `parentRequired: true | false | null` on repeatable groups in `scan-phase.mjs` and compare it in `form-match.mjs`. Gate nonexception repeatables (License/Certificate, Skill, Language) on `parentRequired === true` while preserving Experience, Education, and Links behavior. Pass structured certifications, skills, options, and entry context to bank, Haiku, and Sonnet without inventing missing facts.
- [ ] **Result:** Optional repeatable sections with required inner fields no longer create false unresolved questions, while required sections resolve from explicit candidate facts or surface for review.
- [ ] **Verification:**
  - Unit: Focused scanner, form-match, and resolution tests plus `corepack pnpm verify`.
  - Live: With owner authorization, rescan job `44869` only, visually verify parent flags, and run `resolve --force` for its existing pairs (`DRY_FILL=true`, no fill or submit).
  - Perf: Measure `resolve` duration on job `44869` against the pre-change baseline; fail if latency increases by more than 20% or adds extra AI calls for optional groups.
- [ ] **Pause/rollback:** Keep `parentRequired=null` and stop automatic resolution for any form variant lacking a reliable parent marker. No database migration is required.

---

## PR 3: Railway runtime and dashboard security prep

- [ ] **Depends on:** PR 1.
- [ ] **Files:** `scripts/serve-viewer.mjs`, `src/dashboard/commands.mjs`, `tools/form-viewer/index.html`, `package.json`, `.env.example`, `Dockerfile`, `test/viewer.test.ts`, `test/dashboard-commands.test.ts`, `docs/DEPLOYMENT.md`, and `STATE.md`.
- [ ] **Change:**
  - Bind `0.0.0.0` when `HOST` is set or `PORT` is provided by Railway, reading `process.env.PORT || process.env.VIEWER_PORT || 3333`. Allow configured `ALLOWED_ORIGIN` alongside loopback in origin checks.
  - Add developer email/password sign-in with an `HttpOnly`, `SameSite=Lax` HMAC-signed session cookie (`DASHBOARD_AUTH_SECRET`, `DEVELOPER_EMAIL`, `DEVELOPER_PASSWORD`, `DASHBOARD_AUTH_ENABLED`) gating all dashboard routes and `/api/*` except `/api/health`.
  - Recover orphaned `dashboard_runs` rows in `status='running'` on server startup by marking them `failed` with `error_code='server_restarted'` so container restarts do not block future runs via the unique active-run index.
  - Support `ARTIFACT_DIR` (pointing to a persistent Railway Volume such as `/data` in production, keeping the existing private local directory as default) for captures and fill reports.
  - Add `"start": "node scripts/serve-viewer.mjs"` to `package.json` and a `Dockerfile` based on the matching Playwright image with `corepack pnpm install --frozen-lockfile`.
- [ ] **Result:** The dashboard runs securely behind authentication on a public Railway URL, survives restarts without wedged run locks, and persists captures on a mounted volume.
- [ ] **Verification:**
  - Unit: Add tests for unauthenticated `401` rejection, valid login cookie access, `ALLOWED_ORIGIN` validation, startup stale-run recovery, and `ARTIFACT_DIR` capture reading; run `corepack pnpm verify`.
  - Live: Start the server locally with `DASHBOARD_AUTH_ENABLED=true` and `ARTIFACT_DIR` set to a temp directory, sign in via browser, verify `/api/health` is `200`, verify unauthenticated `/api/dashboard-runs` returns `401`, and verify a stale `running` row clears on boot.
  - Perf: Startup and `/api/health` under 500 ms; fail if auth or stale-run recovery adds more than 1000 ms to boot.
- [ ] **Pause/rollback:** Disable `DASHBOARD_AUTH_ENABLED` locally or revert the PR; no database schema change is required.

---

## PR 4: Railway deployment and live smoke (owner-gated)

- [ ] **Depends on:** PR 3 merged to `main` and explicit owner deploy approval.
- [ ] **Scope:** Authenticate Railway CLI, create/link the Railway service from `main`, attach a persistent volume at `/data` (`ARTIFACT_DIR=/data`), set env vars (`DATABASE_URL`, `DRY_FILL=true`, `DASHBOARD_AUTH_ENABLED=true`, `DASHBOARD_AUTH_SECRET`, `DEVELOPER_EMAIL`, `DEVELOPER_PASSWORD`, `ALLOWED_ORIGIN`, `ANTHROPIC_*`, `ZOHO_*`, `ORACLE_*`), and confirm AWS PostgreSQL network access from Railway.
- [ ] **Verification:** Check live `GET /api/health` (`200` with `db: true`), sign in to the Railway dashboard URL, and run one read-only command preview (`DRY_FILL=true`).
- [ ] **Pause/rollback:** Pause triggers, set `DRY_FILL=true`, and roll back to the prior Railway deployment if any issue appears.

---

## What stays unproven until live runs

- Oracle `@applywizard.ai` outbound OTP delivery/throttling during live `DRY_FILL=true` runs.
- AWS PostgreSQL inbound network reachability from Railway egress IPs.
- Container memory stability under concurrent Playwright scans on the chosen Railway plan.
