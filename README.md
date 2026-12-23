# @raiton/workflow — Durable workflows

**English** | [Français](./README.fr.md)

> Sagas, compensation, timers, human tasks, versioning and traces.

**Family**: Application Services & DX  
**Target framework**: Raiton `6.23.2-beta.51`

## Role

`@raiton/workflow` provides durable workflows for the Raiton framework: sagas
with per-step compensation, durable timers with an injectable clock, human
tasks with decisions, expirations and escalation, immutable definition
versioning with explicit migration, signals and replayable traces.

It complements Raiton queues, events, scheduler and CQRS for long-running,
critical processes such as DSRs, onboarding, orders and agents requiring
approval. The workflow kernel is ORM-agnostic and persistence always goes
through an explicit `WorkflowAdapter` contract.

## Quick start

```ts
import {
  createWorkflowKernel,
  MemoryWorkflowAdapter,
} from "@raiton/workflow"

const kernel = createWorkflowKernel({
  capabilities: [
    "foundation", "sagas", "compensation", "timers",
    "human-tasks", "versioning", "traces",
  ],
}, {
  adapter: new MemoryWorkflowAdapter(),
  validateSecrets: false, // set WORKFLOW_SIGNING_KEY / WORKFLOW_ENCRYPTION_KEY in production
})

kernel.registerHandler("reserve", async ({ input }) => ({ id: "reservation-1", input }))
kernel.registerHandler("release", async ({ context }) => ({ released: true, context }))
kernel.registerHandler("charge", async () => {
  throw new Error("payment provider unavailable")
})

await kernel.versioning.publish({
  name: "order",
  steps: [
    { key: "reserve", action: "reserve", compensation: { action: "release" } },
    { key: "charge", action: "charge", compensation: { action: "refund" } },
  ],
  policies: { failure: "compensate" },
})

const run = await kernel.sagas.start("order", { orderId: "o-1" }, {
  actorId: "user-1",
  correlationId: "req-1",
})

console.log(run.status) // "compensated" — reserve was compensated in reverse order
```

In a Raiton application, mount the Bolt through the Artifact Bridge
(`package.json#raiton.artifacts` points to `source/artifacts.ts`); do not
register routes, jobs or MCP tools manually. Configure it under
`raiton.config.*` / `raiton-workflow.config.json`:

```json
{
  "capabilities": ["foundation", "sagas", "compensation", "timers", "human-tasks", "versioning", "traces"],
  "persistence": {
    "orm": "drizzle",
    "dialect": "postgres",
    "directory": "source/database",
    "tablePrefix": "workflow_",
    "strategy": "row",
    "manifest": "raiton-workflow.persistence.json"
  },
  "policies": {
    "failure": "compensate",
    "maxDurationSeconds": 86400,
    "maxSteps": 1000,
    "retry": { "maxAttempts": 3, "backoffMs": 100 },
    "signalPolicy": "buffer"
  }
}
```

Required secrets when the module is enabled (fail-closed):
`WORKFLOW_SIGNING_KEY` and `WORKFLOW_ENCRYPTION_KEY`.

## Capabilities

| Capability | Description | Requires | Surfaces |
|---|---|---|---|
| `foundation` | Kernel, config, adapter contract, plugin, diagnostics, CLI. | — | REST, CLI |
| `sagas` | Step definitions, transitions, states, signals, retries and crash recovery. | foundation | REST, GraphQL, MCP, CLI |
| `compensation` | Per-step compensating actions, reverse order, idempotency and explicit blocking. | sagas | REST, MCP |
| `timers` | Durable deadlines, reminders, delays and resume with an injectable clock. | sagas | REST, CLI |
| `human-tasks` | Tasks, assignment, contractual form, decision, expiration and escalation. | sagas | REST, MCP, Studio |
| `versioning` | Immutable definition versions, compatibility and explicit migration. | sagas | REST, CLI |
| `traces` | Timeline, steps, errors, compensations, audit evidence and replay. | sagas | REST, Studio |

Each capability is independently toggleable. A disabled capability refuses
operations with `WORKFLOW_CAPABILITY_DISABLED` and writes no records. Capability
definitions declare their routes, commands, MCP tools and events
(`CAPABILITY_DEFINITIONS`).

## Surfaces

- **CQRS**: one command/query contract per action in `source/cqrs/contracts.ts`
  and one handler per contract in `source/cqrs/handlers.ts`.
- **REST**: `/workflows/*` guarded by `@Authenticate("jwt")` and `@Scopes`
  (`workflow:start`, `workflow:read`, `workflow:signal`, `workflow:tasks`,
  `workflow:write`) plus public `/workflows/health`.
- **GraphQL**: optional `WorkflowGraphQLResolver` delegating to the same
  services and guards.
- **MCP**: server `workflow` exposing `workflow.start` (`workflow:start`),
  `workflow.signal` (`workflow:signal`), `workflow.status` (`workflow:read`) and
  `workflow.tasks` (`workflow:tasks`) with rate limiting.
- **CLI**: `raiton workflow init`, `start`, `inspect`, `doctor`, `generate` via
  `RaitonCommand`/`defineCli` and standalone `raiton-workflow` binary.
  Supports readable and JSON output, stable exit codes and confirmation for
  configuration overwrite.
- **Studio**: `WORKFLOW_STUDIO_RESOURCES` generated from the same CQRS
  contracts (runs, definitions, tasks, timers, traces) without a second admin UI.

## Delivered implementation

| Area | Files |
|---|---|
| Domain types & capabilities | `source/types.ts` |
| Configuration, validation, capability resolution | `source/config.ts` |
| Stable error catalogue | `source/errors.ts`, `docs/errors.md`, `docs/errors.fr.md` |
| Adapter contract, memory & JSON-file reference adapters | `source/adapters/` |
| Kernel, runtime, handler registry, trace/audit/event helpers | `source/kernel.ts` |
| Saga engine, retries, signals, compensation, crash recovery | `source/services/sagas.ts` |
| Timers, human tasks, versioning, traces/replay | `source/services/` |
| Typed lifecycle events (`defineEvent`) | `source/events.ts` |
| Raiton plugin, health & diagnostics | `source/plugin.ts` |
| Artifact Bridge barrel | `source/artifacts.ts` |
| CQRS contracts/handlers | `source/cqrs/` |
| REST, GraphQL, MCP, Studio | `source/controllers/`, `source/graphql/`, `source/mcp/`, `source/studio.ts` |
| Queue processors & scheduler | `source/jobs.ts` |
| Schema-first HTTP contracts | `source/http/contracts.ts` |
| ORM-agnostic model & generator | `source/persistence/` |
| CLI service, commands, binary | `source/cli/`, `source/commands/`, `source/bin/` |

### Compensation and crash recovery

- Steps run in declaration order and every transition is persisted.
- On failure, completed steps with a compensation are compensated in reverse
  order with stable idempotency keys.
- A failed compensation blocks the run (`blocked`) and emits
  `workflow.compensation.failed` / `workflow.run.blocked`; fix the handler then
  call `workflow.run.resume` to retry failed compensations.
- Step handler results are stored under an idempotency key; replaying a step
  after a crash reuses the persisted result and never applies a double effect.
- `kernel.sagas.recover()` processes due timers and resumes non-terminal runs.

### Timers, human tasks and signals

- Timers are persisted with a unique key, fired once (status transition happens
  before callbacks), restored after restart and driven by an injectable clock.
- Human tasks capture assignment, role/queue, form schema, deadline and
  escalation policy. Decisions record actor and timestamp and resume the run;
  expiration applies reassignment or cancellation, and emits events.
- Signals are buffered by default or rejected according to `signalPolicy`;
  a signal arriving before its wait step is never lost silently.

### Versioning and traces

- Definition versions are immutable; identical republish is idempotent and
  mutation of an existing version is refused.
- Running executions keep their version. Migration is explicit and refused when
  a step key disappears (`WORKFLOW_VERSION_INCOMPATIBLE`).
- Traces form an ordered timeline of steps, signals, timers, tasks,
  compensations and errors, with deterministic `replay()` and audit evidence.

### Hooks

Optional `WorkflowHooks` can sign traces through `@raiton/vault` and forward
audit evidence to `@raiton/compliance`; a failing hook never breaks a
transition. No LLM provider or ORM is coupled to the core.

## Documentation

- [Quick start & overview](./README.md) (this file)
- [Error catalogue](./docs/errors.md) — [français](./docs/errors.fr.md)
- [Migration guide](./docs/migrations.md) — [français](./docs/migrations.fr.md)
- [Agent summary](./llms.txt) and [AGENTS.md](./AGENTS.md)

## Testing

```bash
bun install
bun run typecheck
bun test tests
```

The suite covers public exports and Artifact Bridge classification, config and
fail-closed validation, sagas/compensation/recovery, durable timers, human
tasks/escalation, signals, versioning/migrations, multi-tenant isolation,
audit/event redaction, hooks, REST/GraphQL/MCP/CQRS/Studio surfaces, CLI and
persistence generation, plus contract parity between the memory and JSON-file
reference adapters.

Deterministic mode is provided by the injectable clock (`now`) and the
`MemoryWorkflowAdapter` or `JsonFileWorkflowAdapter`.

## Deployment modes

- **Single process / tests**: `MemoryWorkflowAdapter` or `JsonFileWorkflowAdapter`.
- **Production**: generated ORM adapter (`raiton workflow generate --orm ...`)
  bound to your ORM client, with queues `workflow-timers` and
  `workflow-human-tasks` and the maintenance scheduler.
- **Multi-tenant**: `multiTenant: true`; the tenant is resolved server-side and
  absent, unknown and foreign resources produce the same refusal.

## Principles

- ORM-agnostic core; no concrete database client imported.
- Fail-closed configuration and adapter validation.
- No secret in logs, events, traces or snapshots; inputs are sanitized.
- One CQRS handler per action; all surfaces delegate to the same services.
- Bilingual documentation: English default (`README.md`, `docs/*.md`) and
  French (`README.fr.md`, `docs/*.fr.md`).

## License

MIT
