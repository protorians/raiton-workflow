# @raiton/workflow — Durable workflows

**English** | [Français](./README.fr.md)

> Sagas, compensation, timers, human tasks, versioning and traces.

**Family** : Application Services & DX  
**Target framework** : Raiton `6.22.0-beta.48`

## Role

`@raiton/workflow` provides durable workflows: sagas, compensations, timers, human tasks, signals, versioning and traces. It complements Raiton queues and CQRS for long-running, critical processes such as DSRs, onboarding, orders and agents requiring approval.

## Capabilities

| Capability | Description | Depends on |
|---|---|---|
| `sagas` | Step definitions, transitions, states, signals and crash recovery. | — |
| `compensation` | Per-step compensating actions, idempotency and reverse order. | sagas |
| `timers` | Deadlines, reminders, delays and resume with an injectable clock. | sagas |
| `human-tasks` | Human tasks, assignment, form, decision and expiration. | sagas |
| `versioning` | Definition versions, compatibility of running executions and migration. | sagas |
| `traces` | Timeline, steps, errors, compensations and replay. | sagas |

## Surfaces

- **REST**: routes generated from schema-first contracts.
- **GraphQL**: optional surface delegated to the same handlers and guards.
- **MCP**: `workflow.start`, `workflow.signal`, `workflow.status`, `workflow.tasks`.
- **CLI**: `raiton workflow init`, `raiton workflow start`, `raiton workflow inspect`, `raiton workflow doctor`.
- **Studio**: admin resources generated from contracts.

## Dependencies

- **Raiton**: CQRS, queues, events, scheduler, outbox and observability.
- **`@raiton/auth`**: actors, roles and human task scopes.
- **`@raiton/notify`**: deadline and escalation notifications.
- **`@raiton/agents`**: durable agent approvals.
- **`@raiton/compliance`**: DSR and evidence.
- **`@raiton/studio`**: inspection and human tasks.

## "Raiton Bolt 2026" standard

- [x] Toggleable capabilities and validated configuration.
- [x] Adapter contract + in-memory + ORM generation.
- [x] Schema-first contracts → REST, OpenAPI, client, MCP, structured outputs.
- [x] CQRS, events, queues, outbox and idempotency.
- [x] CLI, diagnostics, migrations and Studio resources.
- [x] Vault, compliance and AI hooks.
- [x] FR/EN documentation, tests and contract snapshots.

## Getting started with SpecKit

> The `.specify/` scaffold and `.agents/skills/` skills are shared from `raiton-auth`. Copy these folders into the module (or run SpecKit from the module repository) before running the commands.

```bash
# From the module directory
$speckit-clarify specs/001-workflow-foundation/spec.md
$speckit-plan specs/001-workflow-foundation/spec.md
$speckit-tasks specs/001-workflow-foundation/spec.md
```
