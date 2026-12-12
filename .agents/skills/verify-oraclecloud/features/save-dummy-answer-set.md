Status: DRAFT

# Save a dummy answer set

The form viewer lets an owner save answers for a synthetic candidate into the private local test store. This path does not write to PostgreSQL or Oracle.

## Sub-features

- `dummy-answer-entry` records a synthetic client key and a typed form value.
- `dummy-answer-save` persists the answer set and returns an ID.

## How to get to it (user POV)

- Open the saved synthetic form in the local Oracle Form Visual Reviewer.
- Enter the dummy client key and answer, then choose `Save Answer Set`.

## Driving it with Playwright

Preconditions:

- The isolated instance is running and the doctor check reports `db: false` and `dryFill: true`.
- Read [the skill instructions](../SKILL.md) for the evidence path and cleanup command.

- **Enter synthetic data.** Fill `#testClientKey` with `verification-client` and `[data-question="verify:first-name"]` with `Synthetic Candidate`.
- **Save through the UI.** Click `#saveAnswerSet`. The status text says `Saved answer set <UUID>` and the saved value appears in the page's visible draft.
- **Prove the side effect.** Read the answer-set JSON through the private `createTestAnswerStore` instance and confirm the question key and synthetic value. Do not treat the API response alone as persistence proof.
- **Capture evidence.** Save before/after screenshots, ARIA snapshots, the answer-set ID, and a proof summary under the printed `evidenceDir`.

## Gotchas

- The test store rejects a directory inside the repository. Keep it in the system temporary directory.
- Use only synthetic values and the `.invalid` test mailbox configured by the harness.
- Never run `fill:dry-run` as part of this feature; it may contact Oracle even when it does not submit.
