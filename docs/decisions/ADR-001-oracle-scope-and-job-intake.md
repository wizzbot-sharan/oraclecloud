Status: DRAFT

# ADR-001: Oracle scope and existing job intake

## Context
The first release needs a bounded target and already has job-to-client links.

## Decision
Target public Oracle Recruiting Cloud application flows. Read URLs and eligible client links from the existing `jobs` table. Start at 150–200 clients and allow for 500–1,000 later; daily volume is open.

## Alternatives
Discover jobs automatically or support multiple platforms from the start.

## Consequences
The first release can focus on form accuracy. Other platforms and discovery remain backlog items. Capacity design awaits volume data.
