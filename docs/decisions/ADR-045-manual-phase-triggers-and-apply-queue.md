Status: DRAFT

# ADR-045: Manually trigger phases and let Apply queue fills

## Context
The owner wants explicit processing controls. Later CAs and developers should be able to initiate one client application.

## Decision
Developer manually triggers sync, scan, and resolution by dashboard button or command. A mapped CA or developer clicks Apply after required-answer review; that click is the per-application approval and queues a fill that may run immediately. With the global gate closed, fill captures pages and stops before submission. Opening the global gate permits approved attempts to submit.

## Alternatives
Automatically process all jobs on deploy; require a second developer trigger after each CA Apply click.

## Consequences
Trigger scope, count, actor claim, and gate state need audit and tests. The initial local dashboard is developer-only; CA Apply comes later.
