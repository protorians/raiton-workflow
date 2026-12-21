# Migration guide

**English** | [Français](./migrations.fr.md)

## Adapter contract

`WorkflowAdapter` is versioned through `adapter.version` and explicitly
validated before the first request. Any breaking change to the contract
(repository shape, required operation, transaction semantics) is a major
change. To upgrade:

1. Regenerate the adapter (`raiton workflow generate --orm <orm> --patch`) or
   update your custom adapter.
2. Implement every operation named by `WORKFLOW_ADAPTER_INCOMPLETE`.
3. Run the contract suite (`bun test tests`).

## Configuration

Configuration is validated at startup. Unknown capability names, missing
dependencies, out-of-range values and absent secrets are refused with
`WORKFLOW_CONFIG_INVALID`, `WORKFLOW_CAPABILITY_DEPENDENCY` or
`WORKFLOW_SECRET_MISSING`. The `capabilities` field is written with canonical
names (`foundation`, `sagas`, `compensation`, `timers`, `human-tasks`,
`versioning`, `traces`); numeric codes (`001`–`007`) remain accepted as input.

## Definitions and versions

Definitions are immutable per version. Publishing a definition with a new
`version` supersedes the active version for new runs, while running executions
keep their `definitionVersion`. Use `workflow.run.migrate` (or
`POST /workflows/runs/:id/migrate`) only when the target version still contains
every step key of the current version; otherwise the migration is refused with
`WORKFLOW_VERSION_INCOMPATIBLE`. Missing step rows for appended steps are
created automatically and the run resumes from its current step.

## Persistence manifest

`raiton-workflow.persistence.json` records the ORM, dialect, table prefix,
capabilities and generated files. `raiton workflow doctor` reports pending
migrations without applying them in production. Regenerate explicitly with
`raiton workflow generate --patch`; the extension zone is preserved.
