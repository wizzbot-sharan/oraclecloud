Status: DRAFT

# ADR-023: Keep browser work outside the dashboard

## Context
Scanning, OTP waiting, and filling are long-running browser tasks; dashboard requests need predictable response times.

## Decision
Run the dashboard and API together. Run sync, scan, resolution, and fill as separate background worker processes using the queue. Keep the resolver within worker code initially, not as another deployable service.

## Alternatives
Run browsers in API requests or deploy a separate service for every function.

## Consequences
Browser crashes do not directly stop the dashboard. Queue state and worker health become operational concerns.
