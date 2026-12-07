Status: DRAFT

# ADR-064: Use the owner's AWS PostgreSQL database

## Context

The repository's earlier plan described a Supabase PostgreSQL database. The owner has since moved the existing application schema and local runtime connection to AWS PostgreSQL. The owner reports that the dashboard migration was applied there; a fresh database-backed viewer query returned 48 linked pairs. Railway connectivity has not been configured or verified.

## Decision

The local application and dashboard use the owner's single AWS PostgreSQL database, preserving the existing schema. The owner applies reviewed SQL manually. Railway is a future target and is not part of this change. Supabase Auth and Storage remain separate planned services unless a later decision changes them.

## Consequences

Tests must use a restricted schema/role or isolated in-memory data; isolation is not yet proven. Database backup/restore and AWS connection settings remain owner-held operational details and must not be copied into the repository. The prior Supabase database-provider choice in ADR-044 is superseded; its one-database and restricted-test-schema intent remains.

## Evidence and open items

The owner reported applying `sql/005_owner_dashboard.sql`. A fresh viewer endpoint returned 48 linked pairs. The owner still needs to restart the existing viewer process and visually review a selected pair and dry-run fill. Exact AWS PostgreSQL service, backup/restore proof, restricted test-role isolation, and Railway connectivity remain OPEN.
