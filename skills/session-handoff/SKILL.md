---
Status: DRAFT
name: session-handoff
description: Use when starting, ending, or transferring a project chat or agent task so the next agent can resume from the repo without relying on chat history.
---

# Session handoff

1. At session start, read `AGENTS.md`, `STATE.md`, and `docs/INTERVIEW_LOG.md` in that order. Then read the active task and only the docs it links. Identify the current stage gate, approved change set, and one next action before editing.
2. If the current state conflicts with a confirmed ADR or dated interview decision, show the owner the conflict, options, and recommended correction. Wait for approval before changing files or choosing a direction.
3. Before session end, make the approved task handoff complete: objective, approved scope, decisions and relevant links, completed work, checks and results, blocker, pending owner approval, and one exact next action. Update the task file within the approved change set. For parallel tasks, leave `STATE.md` to the integrator after reviewed merges; otherwise update it at stage end or when the owner says `save state`.
4. Check that a new chat with only `AGENTS.md`, `STATE.md`, and the linked task can find the needed detail. Add a pointer when context is missing; keep detailed history in the relevant doc or ADR instead of copying the transcript.
5. For a starter prompt to another chat or tool, give repo paths and a brief task status. Keep client records, secrets, OTPs, raw captures, and sensitive answers out of handoffs.
