Status: DRAFT

# ADR-061: Match reviewed questions to live form context

## Context

Oracle can change generated IDs and DOM order between a scan and a candidate fill. A posting can also show several repeaters with the same Add label and field schema. Replaying a saved selector or ordinal could enter an approved answer in the wrong control.

## Decision

Version 2 scan maps give each question and repeater a scan-local key intended for later answer storage, plus visible heading and parent context for live recognition. Before dry-run filling, a fresh section scan must produce a unique semantic match. Generated IDs and order are locator hints only. A missing, changed, or ambiguous match stops approved value writes; a repeater is checked again after opening. Old maps require a new reviewed scan before automated fill.

## Consequences

This tolerates harmless ID and order changes while refusing indistinguishable controls. A heading cannot solve two controls that have identical visible context and schema; those require human review. Synthetic dry-run fill initially supports simple text inputs and text fields inside structured repeaters with a scoped dialog save button. The current CLI overwrites a posting's map, so durable scan revisions do not yet exist. Existing Yes/No probing may affect Oracle's saved draft even when matching blocks a fill. Dropdown, date, checkbox, radio, phone, file, conditional-child, production answer storage, and live candidate fill need separate implementation and review.
