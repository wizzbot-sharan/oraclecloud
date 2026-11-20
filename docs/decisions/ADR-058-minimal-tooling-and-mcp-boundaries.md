Status: DRAFT

# ADR-058 — Minimal tooling and MCP boundaries

## Context

Stage 8 needs repeatable repo checks and three requested MCPs. The owner will initialize Git and requires confirmation before every service action. There is no application code or live service connection in this stage.

## Decision

Use Corepack-pinned pnpm, TypeScript strict checking, ESLint, Vitest, Secretlint, Husky, and synthetic-only GitHub CI. `pnpm verify` is the single check; a disposable proof script demonstrates negative cases. Auto-install the hook through `prepare`. Propose Playwright MCP for isolated browser inspection, Railway MCP for project/service debugging, and project-scoped read-only Supabase MCP. Do not connect Railway or Supabase until per-action owner confirmation is demonstrated in this runtime. Keep agent pre-execution hook claims VERIFY.

## Alternatives

- Manual checks alone: smaller setup, but easy to skip and unprovable.
- Broad live MCP access now: faster inspection, but conflicts with the per-action confirmation requirement and may expose client data.
- More MCPs or a full deployment skeleton now: adds context and scope before the walking skeleton is reviewed.

## Consequences

Local checks and hook failures can be reproduced with synthetic data. GitHub branch protection, live DB policies, Railway services, and MCP authorization remain owner tasks. The generated pnpm lockfile cannot carry a leading DRAFT comment without breaking its parser, so its generated format is an explicit exception; other files retain a DRAFT marker in a syntax-valid position.
