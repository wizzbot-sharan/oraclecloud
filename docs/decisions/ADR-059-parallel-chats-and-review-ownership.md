Status: DRAFT

# ADR-059 — Parallel chats and review ownership

## Context

Fresh chats reduce context drift, but two or three builders editing one working directory or shared state file can overwrite each other. The repository is not yet initialized with Git.

## Decision

Use a fresh builder chat per approved task and a fresh independent reviewer chat per PR. After Git setup, parallelize only independent tasks in separate worktrees and branches. One builder owns overlapping files or migrations; one integrator updates `STATE.md` after reviewed merges. Parallel builders update their task files. The reviewer reads the task and diff before the builder's summary, reports evidence-backed findings, and makes no edits. Until Git exists, file edits are sequential.

## Alternatives

- One long chat for all tasks: fewer handoffs, but more stale context and mixed scope.
- Several chats in one working directory: faster start, but file and state conflicts.
- Parallel migrations in the shared database: faster on paper, but unsafe ordering and rollback ambiguity.

## Consequences

Each task has isolated changes and an independent review. Worktrees and an integrator add light coordination. The owner still approves named change sets and merges; no application implementation begins during this foundation phase.
