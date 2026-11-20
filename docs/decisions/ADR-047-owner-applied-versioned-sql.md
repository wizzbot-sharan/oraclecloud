Status: DRAFT

# ADR-047: Have the owner apply versioned SQL manually

## Context
The owner maintains the single database and does not want deployment to change it automatically.

## Decision
Keep reviewed SQL changes in the repo. The owner checks backups, applies changes manually, and records file/time/outcome before enabling a dependent release.

## Alternatives
Automatic migrations on deploy or unrecorded edits in the SQL editor.

## Consequences
Schema history can drift unless manual application is recorded and checked. A database rollback requires separate repair; code rollback is insufficient.
