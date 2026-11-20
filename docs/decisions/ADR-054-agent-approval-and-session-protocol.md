Status: DRAFT

# ADR-054: Require approval for named agent change sets

## Context
The owner wants agents to do necessary investigation while presenting choices before any file change or new project decision. Chats and tools will change.

## Decision
Allow read-only inspection and diagnosis. Before edits or decisions, present options, a recommendation, and an exact change set for owner approval; approval does not cover added scope. Start sessions with `AGENTS.md`, `STATE.md`, the interview log, and relevant docs. End with change/check/blocker/next-action reporting and approved handoff updates.

## Alternatives
Autonomous implementation within broad goals or approval for every individual file edit.

## Consequences
The owner retains decision control, with more review pauses. A named change set can contain several related files; new scope requires another approval.
