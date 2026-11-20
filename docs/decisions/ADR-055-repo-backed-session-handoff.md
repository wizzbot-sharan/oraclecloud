Status: DRAFT

# ADR-055: Make session handoffs complete in the repo

## Context
The owner switches chats and tools and wants a new agent to continue without missing prior decisions or task progress.

## Decision
Start with `AGENTS.md`, `STATE.md`, and the interview log; load task-linked docs on demand. At handoff, record objective, approved scope, decisions/links, completed work, checks, blockers, pending approvals, and the next action in state and task files. Surface conflicts with confirmed decisions for owner approval. Share only paths and brief status in new-chat prompts, never sensitive content.

## Alternatives
Copy full chat transcripts into new prompts or rely on chat memory alone.

## Consequences
Handoffs stay compact but complete for continuation. Their quality requires review; a file check alone cannot prove that every important fact was captured.
