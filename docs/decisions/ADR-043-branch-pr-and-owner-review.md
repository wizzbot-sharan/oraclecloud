Status: DRAFT

# ADR-043: Review changes through short branches and PRs

## Context
Agents and chats will switch, and changes need an inspectable handoff.

## Decision
Use short feature branches, focused commits, pull requests, applicable verification, and owner approval before merge to `main`.

## Alternatives
Direct pushes to `main` or a long-lived integration branch.

## Consequences
Stage 8 must initialize Git/GitHub and implement CI/branch rules. The current workspace is not yet a Git repository.
