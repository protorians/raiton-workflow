# Changelog

All notable changes to `@raiton/workflow` are documented here.

## 0.1.0-beta.2 — 2026-12-23

### Added

- Decorated mountable artifacts (controllers, CQRS handlers, GraphQL resolvers, MCP servers, schedulers and queue processors) with `@Hookable()` so host applications can observe them with `@HookFor` hooks, plus `tests/hookable.test.ts`.

### Changed

- Raised the Raiton target framework range to `6.23.2-beta.51` across the manifest, configuration and documentation.
- Aligned bilingual documentation with English as the default version.

## [0.1.0-beta.1] — 2026-12-21

### Added

- Foundation kernel, configuration validation, capability resolution and stable
  error catalogue for `@raiton/workflow`.
- ORM-agnostic `WorkflowAdapter` contract with memory and JSON-file reference
  adapters, plus transactional snapshot semantics.
- Durable sagas: ordered steps, retries, idempotent replay, signals (buffer or
  reject), compensation in reverse order, blocked-run intervention and crash
  recovery.
- Durable timers with injectable clock, unique keys and anti-double firing.
- Human tasks with assignment, form schema, decision audit, expiration and
  escalation (reassign or cancel).
- Immutable definition versioning with explicit migration compatibility checks.
- Ordered traces, replay, audit evidence and secret redaction.
- Typed schema-first events and CQRS contracts/handlers.
- Raiton plugin, health/diagnostic report and Artifact Bridge barrel.
- REST controller, GraphQL resolver, MCP tools, Studio resource descriptors,
  queue processors/scheduler and CLI (`init`, `start`, `inspect`, `doctor`,
  `generate`) with standalone binary.
- ORM-agnostic persistence model and generator for six ORM targets.
- Optional vault/compliance hooks.
- Bilingual English/French documentation, error catalogue, migration guide,
  `llms.txt` and `AGENTS.md`, with unit, integration and contract tests.
