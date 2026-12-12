Status: DRAFT

# Reload a dummy answer set

The form viewer can reload a previously saved dummy answer set from the private local test store so an owner can review the restored values.

## Sub-features

- `answer-set-lookup` loads a saved set by its UUID.
- `answer-set-restore` displays the saved value in its original field.

## How to get to it (user POV)

- Save a dummy answer set in the local Oracle Form Visual Reviewer.
- Enter its ID in the saved answer set control and choose `Load Answer Set`.

## Driving it with Playwright

Preconditions:

- A synthetic answer set was saved in this run and its ID is available.
- The doctor check still passes for this run.

- **Load the saved set.** Fill `#loadAnswerSetId` with the saved UUID and click `#loadAnswerSet`.
- **Check restored state.** The status says `Loaded saved answer set`; `[data-question="verify:first-name"]` contains `Synthetic Candidate`.
- **Capture proof.** Save the after-reload screenshot and ARIA snapshot, then compare the visible value with the private-store record.

## Gotchas

- IDs from another run are unavailable because each run has a separate private store.
- A status message alone does not prove restoration; inspect both the visible field and stored record.
