Status: DRAFT

# Inspect a saved form

The form viewer lets an owner inspect fields from a saved scan before preparing a dummy answer set. This recipe uses only the synthetic verification form.

## Sub-features

- `form-select` displays the available saved form in the posting selector.
- `field-display` renders the First Name field from the selected form.

## How to get to it (user POV)

- Open the local Oracle Form Visual Reviewer after starting the isolated verification instance.
- Select `Synthetic verification form` from the form selector when more than one scan is loaded.

## Driving it with Playwright

Preconditions:

- The isolated instance is running and `app.mjs doctor <run-id>` reports `doctor_ok`.
- The synthetic fixture is the only scan loaded.

- **Open the form.** Navigate to the `baseUrl` printed by launch. The page title contains `Oracle Cloud HCM` and the form selector shows `Synthetic verification form`.
- **Inspect the captured field.** Locate `[data-question="verify:first-name"]`. It is an editable field labeled `First Name` in the `Profile` section.
- **Capture proof.** Save an ARIA snapshot and screenshot before entering data. Include the run ID and feature ID `inspect-saved-form` in the proof note.

## Gotchas

- The empty local-only dashboard has no linked pairs; use the saved-form selector for this recipe.
- Do not use files from `.diagnostics/scans`; the verification fixture is synthetic and isolated.
