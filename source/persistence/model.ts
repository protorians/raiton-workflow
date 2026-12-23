import type {CapabilityId} from "../types.ts"

export const MODEL_VERSION = 1
export const GENERATOR_VERSION = "0.1.0-beta.2"

export type EntityArtifact = "schema" | "model" | "repository" | "migration" | "adapter"
export const DEFAULT_ARTIFACTS: EntityArtifact[] = ["schema", "model", "repository", "migration", "adapter"]

export type FieldType = "uuid" | "string" | "text" | "number" | "boolean" | "timestamp" | "json" | "enum"

export interface CanonicalField {
  name: string
  type: FieldType
  nullable?: boolean
  unique?: boolean
  index?: boolean
  reference?: string
  sensitivity?: "public" | "personal" | "encrypted"
}

export interface CanonicalEntity {
  name: string
  table: string
  capability: CapabilityId
  fields: CanonicalField[]
  constraints: string[]
  indexes: string[]
  dependencies: string[]
}

export interface GenerationOptions {
  workdir: string
  orm: "prisma" | "drizzle" | "typeorm" | "kysely" | "sequelize" | "generic"
  dialect: "postgres" | "mysql" | "sqlite"
  capabilities?: string[]
  entities?: string[]
  artifacts?: EntityArtifact[]
  tablePrefix?: string
  tenantStrategy?: "row" | "schema" | "database"
  mode?: "create" | "patch"
}

export interface GeneratedFilePlan {
  path: string
  artifact: EntityArtifact
  capability: CapabilityId
  entity: string
  content: string
  hash: string
  status?: "create" | "update" | "conflict"
}

export interface GenerationPlan {
  orm: GenerationOptions["orm"]
  dialect: GenerationOptions["dialect"]
  tablePrefix: string
  capabilities: string[]
  entities: string[]
  files: GeneratedFilePlan[]
}

const base: CanonicalField[] = [
  {name: "id", type: "uuid", unique: true},
  {name: "created_at", type: "timestamp"},
  {name: "updated_at", type: "timestamp"},
  {name: "tenant_id", type: "uuid", nullable: true, index: true},
]

function entity(
  name: string,
  table: string,
  capability: CapabilityId,
  fields: CanonicalField[],
  options: Partial<Pick<CanonicalEntity, "constraints" | "indexes" | "dependencies">> = {},
): CanonicalEntity {
  return {
    name,
    table,
    capability,
    fields: [...base, ...fields],
    constraints: options.constraints ?? [],
    indexes: options.indexes ?? [],
    dependencies: options.dependencies ?? [],
  }
}

export const CANONICAL_ENTITIES: CanonicalEntity[] = [
  entity("WorkflowDefinition", "workflow_definition", "sagas", [
    {name: "name", type: "string", unique: true},
    {name: "title", type: "string", nullable: true},
    {name: "version", type: "number"},
    {name: "status", type: "enum"},
    {name: "steps", type: "json"},
    {name: "policies", type: "json"},
    {name: "checksum", type: "string"},
    {name: "metadata", type: "json", nullable: true},
  ], {dependencies: ["WorkflowVersion"]}),
  entity("WorkflowVersion", "workflow_version", "versioning", [
    {name: "definition_id", type: "uuid", reference: "WorkflowDefinition"},
    {name: "name", type: "string", index: true},
    {name: "version", type: "number"},
    {name: "status", type: "enum"},
    {name: "steps", type: "json"},
    {name: "policies", type: "json"},
    {name: "checksum", type: "string"},
    {name: "activated_at", type: "timestamp", nullable: true},
    {name: "superseded_at", type: "timestamp", nullable: true},
  ], {constraints: ["uq(tenant_id, name, version)"], dependencies: ["WorkflowDefinition"]}),
  entity("WorkflowRun", "workflow_run", "sagas", [
    {name: "workflow_name", type: "string", index: true},
    {name: "definition_id", type: "uuid", reference: "WorkflowDefinition"},
    {name: "definition_version", type: "number"},
    {name: "status", type: "enum", index: true},
    {name: "input", type: "json", sensitivity: "encrypted"},
    {name: "output", type: "json", nullable: true},
    {name: "context", type: "json"},
    {name: "current_step", type: "string", nullable: true},
    {name: "current_step_index", type: "number"},
    {name: "error", type: "json", nullable: true},
    {name: "actor_id", type: "string", nullable: true},
    {name: "correlation_id", type: "string", nullable: true},
    {name: "started_at", type: "timestamp"},
    {name: "finished_at", type: "timestamp", nullable: true},
    {name: "deadline_at", type: "timestamp", nullable: true},
    {name: "idempotency_key", type: "string", nullable: true, unique: true},
  ], {dependencies: ["WorkflowDefinition"]}),
  entity("WorkflowStep", "workflow_step", "sagas", [
    {name: "run_id", type: "uuid", reference: "WorkflowRun", index: true},
    {name: "key", type: "string"},
    {name: "name", type: "string"},
    {name: "index", type: "number"},
    {name: "type", type: "enum"},
    {name: "status", type: "enum"},
    {name: "input", type: "json", nullable: true},
    {name: "output", type: "json", nullable: true},
    {name: "error", type: "json", nullable: true},
    {name: "attempts", type: "number"},
    {name: "idempotency_key", type: "string", unique: true},
    {name: "started_at", type: "timestamp", nullable: true},
    {name: "finished_at", type: "timestamp", nullable: true},
  ], {constraints: ["uq(run_id, key)"], dependencies: ["WorkflowRun"]}),
  entity("Compensation", "workflow_compensation", "compensation", [
    {name: "run_id", type: "uuid", reference: "WorkflowRun", index: true},
    {name: "step_id", type: "uuid", nullable: true},
    {name: "step_key", type: "string"},
    {name: "action", type: "string"},
    {name: "order", type: "number"},
    {name: "status", type: "enum"},
    {name: "attempts", type: "number"},
    {name: "idempotency_key", type: "string", unique: true},
    {name: "input", type: "json", nullable: true},
    {name: "output", type: "json", nullable: true},
    {name: "error", type: "json", nullable: true},
    {name: "executed_at", type: "timestamp", nullable: true},
  ], {dependencies: ["WorkflowRun"]}),
  entity("Timer", "workflow_timer", "timers", [
    {name: "key", type: "string", unique: true},
    {name: "kind", type: "enum"},
    {name: "status", type: "enum", index: true},
    {name: "due_at", type: "timestamp", index: true},
    {name: "run_id", type: "uuid", nullable: true, reference: "WorkflowRun"},
    {name: "step_key", type: "string", nullable: true},
    {name: "task_id", type: "uuid", nullable: true},
    {name: "payload", type: "json", nullable: true},
    {name: "attempts", type: "number"},
    {name: "fired_at", type: "timestamp", nullable: true},
    {name: "cancelled_at", type: "timestamp", nullable: true},
  ], {dependencies: ["WorkflowRun"]}),
  entity("HumanTask", "workflow_human_task", "human-tasks", [
    {name: "run_id", type: "uuid", reference: "WorkflowRun", index: true},
    {name: "step_key", type: "string"},
    {name: "title", type: "string"},
    {name: "description", type: "text", nullable: true},
    {name: "form", type: "json", nullable: true},
    {name: "assignee", type: "string", nullable: true, index: true},
    {name: "role", type: "string", nullable: true},
    {name: "queue", type: "string", nullable: true},
    {name: "status", type: "enum", index: true},
    {name: "due_at", type: "timestamp", nullable: true},
    {name: "escalation", type: "json", nullable: true},
    {name: "escalation_count", type: "number"},
    {name: "decision", type: "json", nullable: true},
    {name: "decided_by", type: "string", nullable: true},
    {name: "decided_at", type: "timestamp", nullable: true},
    {name: "expired_at", type: "timestamp", nullable: true},
  ], {dependencies: ["WorkflowRun"]}),
  entity("Signal", "workflow_signal", "sagas", [
    {name: "run_id", type: "uuid", reference: "WorkflowRun", index: true},
    {name: "name", type: "string"},
    {name: "payload", type: "json", sensitivity: "encrypted"},
    {name: "correlation_id", type: "string", nullable: true},
    {name: "status", type: "enum"},
    {name: "received_at", type: "timestamp"},
    {name: "consumed_at", type: "timestamp", nullable: true},
    {name: "received_by", type: "string", nullable: true},
  ], {dependencies: ["WorkflowRun"]}),
  entity("WorkflowTrace", "workflow_trace", "traces", [
    {name: "run_id", type: "uuid", reference: "WorkflowRun", index: true},
    {name: "seq", type: "number"},
    {name: "type", type: "string"},
    {name: "at", type: "timestamp"},
    {name: "step_key", type: "string", nullable: true},
    {name: "actor_id", type: "string", nullable: true},
    {name: "correlation_id", type: "string", nullable: true},
    {name: "data", type: "json", nullable: true},
  ], {constraints: ["uq(run_id, seq)"], dependencies: ["WorkflowRun"]}),
  entity("WorkflowAudit", "workflow_audit", "traces", [
    {name: "actor_id", type: "string", nullable: true},
    {name: "resource_type", type: "string"},
    {name: "resource_id", type: "string"},
    {name: "action", type: "string"},
    {name: "decision", type: "string"},
    {name: "correlation_id", type: "string", nullable: true},
    {name: "at", type: "timestamp"},
    {name: "metadata", type: "json", nullable: true},
  ], {dependencies: ["WorkflowRun"]}),
  entity("IdempotencyRecord", "workflow_idempotency", "foundation", [
    {name: "key", type: "string", unique: true},
    {name: "operation", type: "string"},
    {name: "status", type: "enum"},
    {name: "result", type: "json", nullable: true},
  ]),
]

export function entityForCapabilities(capabilities: string[]): CanonicalEntity[] {
  const set = new Set(capabilities)
  return CANONICAL_ENTITIES.filter(entity => set.has(entity.capability))
}
