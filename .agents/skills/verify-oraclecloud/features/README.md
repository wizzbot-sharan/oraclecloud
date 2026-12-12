Status: DRAFT

# OracleCloud verification map

This map covers the local saved-form viewer's synthetic workflow. Read the feature recipe before driving it. The DB-backed owner dashboard and Oracle scan/fill CLI are not covered because this checkout has no isolated database seed workflow, and live Oracle access is outside this verification path.

## Baseline

- Start a unique local-only instance with `node .agents/skills/verify-oraclecloud/scripts/app.mjs launch <run-id>`.
- Require `node .agents/skills/verify-oraclecloud/scripts/app.mjs doctor <run-id>` to report `doctor_ok` with `db: false` and `dryFill: true`.
- Use the synthetic form only. Keep the server terminal open and block non-loopback browser requests.
- Save evidence under the `evidenceDir` printed by launch. Cleanup removes the temporary app and answer store but preserves evidence.

## Features

- [Inspect a saved form](./inspect-saved-form.md) covers the synthetic form selector, field display, and section navigation.
- [Save a dummy answer set](./save-dummy-answer-set.md) covers entering a synthetic answer and confirming private-store persistence.
- [Reload a dummy answer set](./reload-dummy-answer-set.md) covers restoring the saved set in the UI and checking the restored field value.
