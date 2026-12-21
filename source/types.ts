/**
 * Public domain types of @raiton/workflow.
 *
 * The package is ORM agnostic: these types are the canonical model consumed by
 * the core, the memory adapter and every generated adapter.
 */

export const CAPABILITIES = [
  "foundation",
  "sagas",
  "compensation",
  "timers",
  "human-tasks",
  "versioning",
  "traces",
] as const

export type CapabilityId = (typeof CAPABILITIES)[number]

export const CAPABILITY_CODES = {
  foundation: "001",
  sagas: "002",
  compensation: "003",
  timers: "004",
  "human-tasks": "005",
  versioning: "006",
  traces: "007",
} as const

export type CapabilityCode = (typeof CAPABILITY_CODES)[CapabilityId]

/** Anything accepted on input: canonical name, legacy code, or alias. */
export type CapabilityInput = CapabilityId | CapabilityCode | string

export interface CapabilityDefinition {
  id: CapabilityId
  code: CapabilityCode
  label: string
  summary: string
  requires: readonly CapabilityId[]
  aliases: readonly string[]
  routes: readonly string[]
  commands: readonly string[]
  mcpTools: readonly string[]
  events: readonly string[]
}

export const CAPABILITY_DEFINITIONS: readonly CapabilityDefinition[] = [
  {
    id: "foundation",
    code: "001",
    label: "Socle et configuration",
    summary: "Noyau, configuration, adaptateur de persistance, plugin Raiton, diagnostic et CLI.",
    requires: [],
    aliases: ["core", "socle", "base"],
    routes: ["/workflows/health"],
    commands: ["raiton workflow init", "raiton workflow doctor"],
    mcpTools: [],
    events: ["workflow.started", "workflow.installation.completed"],
  },
  {
    id: "sagas",
    code: "002",
    label: "Sagas et exécutions",
    summary: "Définitions d'étapes, transitions, état, signaux et reprise après crash.",
    requires: ["foundation"],
    aliases: ["saga", "runs", "executions"],
    routes: ["/workflows/runs", "/workflows/definitions"],
    commands: ["raiton workflow start", "raiton workflow inspect"],
    mcpTools: ["workflow.start", "workflow.signal", "workflow.status"],
    events: ["workflow.run.started", "workflow.run.completed", "workflow.step.failed"],
  },
  {
    id: "compensation",
    code: "003",
    label: "Compensation",
    summary: "Actions compensatoires par étape, ordre inverse, idempotence et blocage explicite.",
    requires: ["foundation", "sagas"],
    aliases: ["compensate", "rollback"],
    routes: ["/workflows/runs/:id/compensations"],
    commands: ["raiton workflow inspect"],
    mcpTools: ["workflow.status"],
    events: ["workflow.compensation.completed", "workflow.compensation.failed"],
  },
  {
    id: "timers",
    code: "004",
    label: "Timers durables",
    summary: "Échéances, rappels, délais et reprise avec horloge injectable.",
    requires: ["foundation", "sagas"],
    aliases: ["timer", "deadlines", "reminders"],
    routes: ["/workflows/timers"],
    commands: ["raiton workflow doctor"],
    mcpTools: [],
    events: ["workflow.timer.scheduled", "workflow.timer.fired"],
  },
  {
    id: "human-tasks",
    code: "005",
    label: "Tâches humaines",
    summary: "Tâches humaines, assignation, formulaire, décision, expiration et escalade.",
    requires: ["foundation", "sagas"],
    aliases: ["tasks", "human-tasks", "approvals"],
    routes: ["/workflows/tasks"],
    commands: ["raiton workflow inspect"],
    mcpTools: ["workflow.tasks"],
    events: ["workflow.task.created", "workflow.task.completed", "workflow.task.expired"],
  },
  {
    id: "versioning",
    code: "006",
    label: "Versioning des définitions",
    summary: "Versions immuables, compatibilité des exécutions en cours et migration explicite.",
    requires: ["foundation", "sagas"],
    aliases: ["versions", "migration"],
    routes: ["/workflows/definitions/:name/versions"],
    commands: ["raiton workflow doctor"],
    mcpTools: ["workflow.status"],
    events: ["workflow.definition.published", "workflow.run.migrated"],
  },
  {
    id: "traces",
    code: "007",
    label: "Traces et replay",
    summary: "Timeline, étapes, erreurs, compensations, preuve d'audit et replay.",
    requires: ["foundation", "sagas"],
    aliases: ["trace", "timeline", "audit"],
    routes: ["/workflows/runs/:id/traces"],
    commands: ["raiton workflow inspect"],
    mcpTools: ["workflow.status"],
    events: ["workflow.trace.recorded"],
  },
] as const

export type ErrorPolicy = "compensate" | "fail" | "block"

export interface RetryPolicy {
  maxAttempts: number
  backoffMs: number
}

export interface WorkflowPolicies {
  failure: ErrorPolicy
  maxDurationSeconds: number
  maxSteps: number
  retry: RetryPolicy
  signalPolicy: "buffer" | "reject"
  timerQueue: string
  taskQueue: string
}

export interface CompensationDefinition {
  action: string
  input?: unknown
  idempotencyKey?: string
}

export interface HumanTaskEscalation {
  type: "reassign" | "cancel"
  afterSeconds?: number
  assignee?: string
  role?: string
  queue?: string
}

export interface HumanTaskFormField {
  key: string
  label: string
  type: "string" | "number" | "boolean" | "select" | "text"
  required?: boolean
  options?: string[]
}

export interface HumanTaskForm {
  fields: HumanTaskFormField[]
}

export interface HumanTaskDefinition {
  title: string
  description?: string
  assignee?: string
  role?: string
  queue?: string
  form?: HumanTaskForm
  dueInSeconds?: number
  dueAt?: string
  escalation?: HumanTaskEscalation
}

export interface TimerDefinition {
  delaySeconds?: number
  dueAt?: string
  key?: string
  kind?: "deadline" | "reminder" | "delay"
}

export interface SignalDefinition {
  name: string
  timeoutSeconds?: number
}

export type StepType = "action" | "human-task" | "timer" | "wait-signal"

export interface WorkflowStepDefinition {
  key: string
  name?: string
  type?: StepType
  action?: string
  input?: unknown
  compensation?: CompensationDefinition
  retry?: Partial<RetryPolicy>
  onFailure?: ErrorPolicy
  optional?: boolean
  timer?: TimerDefinition
  task?: HumanTaskDefinition
  signal?: SignalDefinition
}

export interface WorkflowDefinitionInput {
  name: string
  title?: string
  version?: number
  status?: "draft" | "active" | "archived"
  steps: WorkflowStepDefinition[]
  policies?: Partial<WorkflowPolicies>
  metadata?: Record<string, unknown>
  tenantId?: string | null
}

export interface BaseRecord {
  id: string
  createdAt: string
  updatedAt: string
  tenantId?: string | null
}

export interface WorkflowDefinition extends BaseRecord {
  name: string
  title?: string | null
  version: number
  status: "draft" | "active" | "archived"
  steps: WorkflowStepDefinition[]
  policies: WorkflowPolicies
  checksum: string
  metadata?: Record<string, unknown>
}

export interface WorkflowVersion extends BaseRecord {
  definitionId: string
  name: string
  version: number
  status: "draft" | "active" | "archived"
  steps: WorkflowStepDefinition[]
  policies: WorkflowPolicies
  checksum: string
  activatedAt?: string | null
  supersededAt?: string | null
}

export type RunStatus =
  | "pending"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "compensating"
  | "compensated"
  | "blocked"
  | "cancelled"

export interface WorkflowRun extends BaseRecord {
  workflowName: string
  definitionId: string
  definitionVersion: number
  status: RunStatus
  input: unknown
  output?: unknown
  context: Record<string, unknown>
  currentStep?: string | null
  currentStepIndex: number
  error?: {code: string; message: string; details?: Record<string, unknown>} | null
  actorId?: string | null
  correlationId?: string | null
  startedAt: string
  finishedAt?: string | null
  deadlineAt?: string | null
  idempotencyKey?: string | null
}

export type StepStatus =
  | "pending"
  | "running"
  | "waiting"
  | "completed"
  | "failed"
  | "skipped"
  | "compensating"
  | "compensated"
  | "compensation-failed"

export interface WorkflowStep extends BaseRecord {
  runId: string
  key: string
  name: string
  index: number
  type: StepType
  status: StepStatus
  input?: unknown
  output?: unknown
  error?: {code: string; message: string; details?: Record<string, unknown>} | null
  attempts: number
  idempotencyKey: string
  startedAt?: string | null
  finishedAt?: string | null
}

export type CompensationStatus = "pending" | "running" | "completed" | "failed"

export interface Compensation extends BaseRecord {
  runId: string
  stepId?: string | null
  stepKey: string
  action: string
  order: number
  status: CompensationStatus
  attempts: number
  idempotencyKey: string
  input?: unknown
  output?: unknown
  error?: {code: string; message: string; details?: Record<string, unknown>} | null
  executedAt?: string | null
}

export type TimerStatus = "pending" | "fired" | "cancelled"
export type TimerKind = "deadline" | "reminder" | "delay"

export interface TimerRecord extends BaseRecord {
  key: string
  kind: TimerKind
  status: TimerStatus
  dueAt: string
  runId?: string | null
  stepKey?: string | null
  taskId?: string | null
  payload?: Record<string, unknown>
  attempts: number
  firedAt?: string | null
  cancelledAt?: string | null
}

export type HumanTaskStatus = "pending" | "assigned" | "completed" | "expired" | "cancelled"

export interface HumanTaskDecision {
  decision: string
  output?: unknown
  comment?: string
}

export interface HumanTask extends BaseRecord {
  runId: string
  stepKey: string
  title: string
  description?: string | null
  form?: HumanTaskForm | null
  assignee?: string | null
  role?: string | null
  queue?: string | null
  status: HumanTaskStatus
  dueAt?: string | null
  escalation?: HumanTaskEscalation | null
  escalationCount: number
  decision?: HumanTaskDecision | null
  decidedBy?: string | null
  decidedAt?: string | null
  expiredAt?: string | null
}

export type SignalStatus = "pending" | "consumed" | "rejected"

export interface SignalRecord extends BaseRecord {
  runId: string
  name: string
  payload: unknown
  correlationId?: string | null
  status: SignalStatus
  receivedAt: string
  consumedAt?: string | null
  receivedBy?: string | null
}

export type TraceType =
  | "workflow.started"
  | "workflow.resumed"
  | "workflow.waiting"
  | "workflow.completed"
  | "workflow.failed"
  | "workflow.compensated"
  | "workflow.blocked"
  | "workflow.cancelled"
  | "workflow.migrated"
  | "workflow.compensating"
  | "step.started"
  | "step.waiting"
  | "step.completed"
  | "step.failed"
  | "step.skipped"
  | "compensation.started"
  | "compensation.completed"
  | "compensation.failed"
  | "signal.received"
  | "signal.consumed"
  | "signal.rejected"
  | "timer.scheduled"
  | "timer.fired"
  | "timer.cancelled"
  | "task.created"
  | "task.completed"
  | "task.expired"
  | "task.escalated"
  | "task.assigned"
  | "definition.published"

export interface WorkflowTrace extends BaseRecord {
  runId: string
  seq: number
  type: TraceType
  at: string
  stepKey?: string | null
  actorId?: string | null
  correlationId?: string | null
  data?: Record<string, unknown>
}

export interface WorkflowAudit extends BaseRecord {
  actorId?: string | null
  resourceType: string
  resourceId: string
  action: string
  decision: string
  correlationId?: string | null
  at: string
  metadata?: Record<string, unknown>
}

export interface IdempotencyRecord extends BaseRecord {
  key: string
  operation: string
  status: "completed"
  result?: unknown
}

export interface WorkflowOperationContext {
  actorId?: string | null
  tenantId?: string | null
  correlationId?: string | null
  requestId?: string | null
  ip?: string | null
  metadata?: Record<string, unknown>
}

export interface RepositoryQuery {
  limit?: number
  offset?: number
  orderBy?: string
  order?: "asc" | "desc"
}

export interface Repository<T extends BaseRecord> {
  findById(id: string): Promise<T | null>
  findOne(where: Partial<T>): Promise<T | null>
  findMany(where?: Partial<T>, query?: RepositoryQuery): Promise<T[]>
  count(where?: Partial<T>): Promise<number>
  create(data: Omit<T, "id" | "createdAt" | "updatedAt"> & Partial<Pick<T, "id" | "createdAt" | "updatedAt">>): Promise<T>
  update(id: string, patch: Partial<T>): Promise<T | null>
  delete(id: string): Promise<boolean>
  clear(): Promise<void>
}

export interface WorkflowAdapter {
  readonly name: string
  readonly version: string
  readonly capabilities: CapabilityId[]
  definitions: Repository<WorkflowDefinition>
  versions: Repository<WorkflowVersion>
  runs: Repository<WorkflowRun>
  steps: Repository<WorkflowStep>
  compensations: Repository<Compensation>
  timers: Repository<TimerRecord>
  tasks: Repository<HumanTask>
  signals: Repository<SignalRecord>
  traces: Repository<WorkflowTrace>
  audits: Repository<WorkflowAudit>
  idempotency: Repository<IdempotencyRecord>
  transaction<T>(fn: (adapter: WorkflowAdapter) => Promise<T>): Promise<T>
}

export interface WorkflowSecretsConfig {
  signingKeyEnv: string
  encryptionKeyEnv: string
}

export interface WorkflowPersistenceConfig {
  orm?: "prisma" | "drizzle" | "typeorm" | "kysely" | "sequelize" | "generic"
  dialect: "postgres" | "mysql" | "sqlite"
  directory: string
  tablePrefix: string
  strategy: "row" | "schema" | "database"
  manifest: string
}

export interface WorkflowObservabilityConfig {
  logLevel: "debug" | "info" | "warn" | "error" | "silent"
  metrics: boolean
  traces: boolean
}

export interface WorkflowModuleConfig {
  capabilities: CapabilityId[]
  multiTenant: boolean
  policies: WorkflowPolicies
  signals: {defaultPolicy: "buffer" | "reject"; bufferTtlSeconds: number}
  tasks: {defaultDueSeconds: number; maxEscalations: number}
  timers: {pollIntervalSeconds: number; maxAttempts: number}
  persistence: WorkflowPersistenceConfig
  secrets: WorkflowSecretsConfig
  observability: WorkflowObservabilityConfig
  quotas: {maxActiveRuns: number; maxActiveRunsPerTenant: number | null}
}

export interface WorkflowModuleConfigInput {
  capabilities?: CapabilityInput[] | string
  multiTenant?: boolean
  policies?: Partial<WorkflowPolicies>
  signals?: Partial<WorkflowModuleConfig["signals"]>
  tasks?: Partial<WorkflowModuleConfig["tasks"]>
  timers?: Partial<WorkflowModuleConfig["timers"]>
  persistence?: Partial<WorkflowPersistenceConfig>
  secrets?: Partial<WorkflowSecretsConfig>
  observability?: Partial<WorkflowObservabilityConfig>
  quotas?: Partial<WorkflowModuleConfig["quotas"]>
  adapter?: unknown
  [key: string]: unknown
}

export interface WorkflowHealthCheck {
  name: string
  status: "pass" | "warn" | "fail"
  message?: string
  remediation?: string
}

export interface WorkflowHealthReport {
  status: "healthy" | "degraded" | "unhealthy"
  adapter: string
  adapterVersion: string
  capabilities: CapabilityId[]
  pendingMigrations: string[]
  checks: WorkflowHealthCheck[]
}

export interface WorkflowHooks {
  vault?: {
    encrypt?(value: unknown, input: {tenantId?: string | null; purpose: string}): Promise<unknown> | unknown
    sign?(value: unknown): Promise<string> | string
  }
  compliance?: {
    evidence?(entry: {
      resourceType: string
      resourceId: string
      action: string
      decision: string
      actorId?: string | null
      tenantId?: string | null
      correlationId?: string | null
      metadata?: Record<string, unknown>
    }): Promise<void> | void
  }
  agents?: {
    resources?(): unknown[]
  }
}

export type StepHandler = (input: {
  run: WorkflowRun
  step: WorkflowStep
  definition: WorkflowStepDefinition
  input: unknown
  context: Record<string, unknown>
  idempotencyKey: string
  signal?: unknown
  decision?: HumanTaskDecision
}) => Promise<unknown> | unknown
