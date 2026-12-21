# AGENTS.md — @raiton/workflow

## Invariants

- ORM-agnostic core: never import Prisma, Drizzle, TypeORM, MikroORM, Kysely or
  a concrete SQL client from `source/`. Persistence goes through `WorkflowAdapter`.
- Fail-closed: missing secrets, unknown capabilities, missing dependencies and
  incomplete adapters must throw a `WorkflowError` with an actionable hint.
- No permissive defaults for secrets. Never log secrets or personal data.
- Every capability is independently toggleable; disabled capabilities fail with
  `WORKFLOW_CAPABILITY_DISABLED` and write no records.
- All surfaces (REST, GraphQL, MCP, CLI, CQRS handlers) delegate to the same
  kernel services; never duplicate business rules.
- Tenant isolation: in multi-tenant mode the tenant is resolved server-side and
  absent/foreign resources return the same not-found refusal.
- `specs/` and `.specify/` are local only and never committed.
- Documentation is bilingual: `README.md` / `docs/*.md` in English,
  `README.fr.md` / `docs/*.fr.md` in French. Never create `README.en.md`.

## Commands

```bash
bun install
bun run typecheck
bun test tests
bun run source/bin/index.ts workflow doctor
```

## Key files

- `source/types.ts` — capabilities, entities, adapter contract.
- `source/config.ts` — defaults, capability resolution, validation.
- `source/kernel.ts` — runtime, trace/audit/event helpers, handler registry.
- `source/services/sagas.ts` — execution loop, retries, compensation recovery.
- `source/services/timers.ts` — durable timers with idempotent firing.
- `source/services/tasks.ts` — human tasks, decisions, expiration, escalation.
- `source/services/versioning.ts` — immutable versions and explicit migrations.
- `source/services/traces.ts` — timeline, audit and replay.
- `source/plugin.ts` — idempotent Raiton plugin and health report.
- `source/artifacts.ts` — Artifact Bridge barrel.
- `source/persistence/` — canonical model and ORM-agnostic generator.
- `source/cli/` and `source/commands/` — `raiton workflow ...` CLI and binary.
