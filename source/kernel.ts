import crypto from "node:crypto"
import {
  resolveWorkflowConfig,
  validateCapabilityComposition,
  validateWorkflowSecrets,
} from "./config.ts"
import {MemoryWorkflowAdapter, validateWorkflowAdapter} from "./adapters/memory.ts"
import {WORKFLOW_ERRORS, WorkflowError} from "./errors.ts"
import * as eventsModule from "./events.ts"
import {WorkflowEventPublisher, sanitizeSecrets} from "./events.ts"
import {VersioningService} from "./services/versioning.ts"
import {TimersService} from "./services/timers.ts"
import {HumanTasksService} from "./services/tasks.ts"
import {TracesService} from "./services/traces.ts"
import {SagasService} from "./services/sagas.ts"
import type {
  CapabilityId,
  StepHandler,
  TraceType,
  WorkflowAdapter,
  WorkflowAudit,
  WorkflowModuleConfig,
  WorkflowHooks,
  WorkflowModuleConfigInput,
  WorkflowOperationContext,
  WorkflowRun,
  WorkflowTrace,
} from "./types.ts"

let providedAdapter: WorkflowAdapter | (() => WorkflowAdapter) | null = null
let lastKernel: WorkflowKernel | null = null

export function setWorkflowAdapter(adapter: WorkflowAdapter | (() => WorkflowAdapter) | null): void {
  providedAdapter = adapter
}

export function getWorkflowAdapter(): WorkflowAdapter {
  if (!providedAdapter) return new MemoryWorkflowAdapter()
  return typeof providedAdapter === "function" ? providedAdapter() : providedAdapter
}

export function getWorkflowKernel(): WorkflowKernel | null {
  return lastKernel
}

export interface WorkflowKernelOptions {
  adapter?: WorkflowAdapter
  now?: () => number
  validateSecrets?: boolean
  hooks?: WorkflowHooks
}

function isResolvedConfig(value: unknown): value is WorkflowModuleConfig {
  const candidate = value as WorkflowModuleConfig | undefined
  return Boolean(candidate && candidate.policies && candidate.signals && candidate.tasks && candidate.secrets && candidate.quotas)
}

export class WorkflowKernel {
  readonly config: WorkflowModuleConfig
  readonly adapter: WorkflowAdapter
  readonly events: WorkflowEventPublisher
  readonly hooks: WorkflowHooks
  readonly handlers = new Map<string, StepHandler>()
  readonly eventsModule = eventsModule
  readonly versioning: VersioningService
  readonly timers: TimersService
  readonly tasks: HumanTasksService
  readonly traces: TracesService
  readonly sagas: SagasService

  constructor(
    config: WorkflowModuleConfig,
    adapter: WorkflowAdapter,
    private readonly clock: () => number = () => Date.now(),
    hooks: WorkflowHooks = {},
  ) {
    this.hooks = hooks
    validateWorkflowAdapter(adapter)
    validateCapabilityComposition(config)
    const supported = new Set(adapter.capabilities)
    const missingCapabilities = config.capabilities.filter(capability => !supported.has(capability))
    if (missingCapabilities.length) {
      throw new WorkflowError(WORKFLOW_ERRORS.ADAPTER_INCOMPLETE, {
        adapter: adapter.name,
        missingCapabilities,
        supported: adapter.capabilities,
        hint: "Activez uniquement les capacités prises en charge ou régénérez l'adaptateur.",
      })
    }
    this.config = {...config, capabilities: resolveWorkflowConfig(config as unknown as WorkflowModuleConfigInput).capabilities}
    this.adapter = adapter
    this.events = new WorkflowEventPublisher()
    this.versioning = new VersioningService(this)
    this.timers = new TimersService(this)
    this.tasks = new HumanTasksService(this)
    this.traces = new TracesService(this)
    this.sagas = new SagasService(this)
  }

  now(): number {
    return this.clock()
  }

  iso(at?: number): string {
    return new Date(at ?? this.now()).toISOString()
  }

  /** Effective tenant boundary. Mono-tenant installations store tenantId = null. */
  tenantOf(ctx: WorkflowOperationContext = {}): string | null {
    if (!this.config.multiTenant) return null
    if (!ctx.tenantId) {
      throw new WorkflowError(WORKFLOW_ERRORS.TENANT_FORBIDDEN, {
        hint: "Le mode multi-tenant exige un tenant résolu côté serveur.",
      })
    }
    return ctx.tenantId
  }

  assertCapability(capability: CapabilityId): void {
    if (!this.config.capabilities.includes(capability)) {
      throw new WorkflowError(WORKFLOW_ERRORS.CAPABILITY_DISABLED, {
        capability,
        active: this.config.capabilities,
        hint: "Activez la capacité dans la configuration ou via `raiton workflow add`.",
      })
    }
  }

  registerHandler(name: string, handler: StepHandler): this {
    this.handlers.set(name, handler)
    return this
  }

  registerHandlers(handlers: Record<string, StepHandler>): this {
    for (const [name, handler] of Object.entries(handlers)) this.handlers.set(name, handler)
    return this
  }

  requireHandler(name: string): StepHandler {
    const handler = this.handlers.get(name)
    if (!handler) {
      throw new WorkflowError(WORKFLOW_ERRORS.HANDLER_MISSING, {
        action: name,
        registered: [...this.handlers.keys()],
        hint: "Enregistrez un handler via kernel.registerHandler(name, fn) avant de démarrer l'exécution.",
      })
    }
    return handler
  }

  async publish(
    definition: {name: string; version?: number},
    payload: Record<string, unknown>,
    ctx: WorkflowOperationContext = {},
  ): Promise<void> {
    await this.events.publish(definition, {
      eventId: crypto.randomUUID(),
      occurredAt: this.iso(),
      ...payload,
      tenantId: ctx.tenantId ?? undefined,
      actorId: ctx.actorId ?? undefined,
      correlationId: ctx.correlationId ?? undefined,
    }, {
      actorId: ctx.actorId ?? null,
      tenantId: ctx.tenantId ?? null,
      correlationId: ctx.correlationId ?? null,
    })
  }

  async recordTrace(
    run: WorkflowRun,
    type: TraceType,
    data: Record<string, unknown> = {},
    ctx: WorkflowOperationContext = {},
  ): Promise<WorkflowTrace> {
    if (!this.config.capabilities.includes("traces")) {
      return {
        id: "",
        runId: run.id,
        seq: 0,
        type,
        at: this.iso(),
        stepKey: typeof data.stepKey === "string" ? data.stepKey : null,
        actorId: ctx.actorId ?? null,
        correlationId: ctx.correlationId ?? null,
        data,
        tenantId: run.tenantId ?? ctx.tenantId ?? null,
        createdAt: this.iso(),
        updatedAt: this.iso(),
      }
    }
    const existing = await this.adapter.traces.findMany({runId: run.id})
    const seq = existing.length + 1
    const stepKey = typeof data.stepKey === "string" ? data.stepKey : null
    const {stepKey: _ignored, ...rest} = data
    let safeData = sanitizeSecrets(rest) as Record<string, unknown>
    if (this.hooks.vault?.sign) {
      try {
        const signature = await this.hooks.vault.sign({runId: run.id, type, seq, data: safeData})
        if (typeof signature === "string" && signature.length) safeData = {...safeData, signature}
      } catch {
        // A failing signer must not break workflow transitions; the trace stays unsigned.
      }
    }
    const trace = await this.adapter.traces.create({
      runId: run.id,
      seq,
      type,
      at: this.iso(),
      stepKey,
      actorId: ctx.actorId ?? run.actorId ?? null,
      correlationId: ctx.correlationId ?? run.correlationId ?? null,
      data: safeData,
      tenantId: run.tenantId ?? ctx.tenantId ?? null,
    })
    await this.publish(eventsModule.WorkflowTraceRecorded, {
      eventId: crypto.randomUUID(),
      runId: run.id,
      type,
      seq,
    }, {...ctx, tenantId: trace.tenantId ?? null})
    return trace
  }

  async recordAudit(
    resourceType: string,
    resourceId: string,
    action: string,
    decision: string,
    ctx: WorkflowOperationContext = {},
    metadata?: Record<string, unknown>,
  ): Promise<WorkflowAudit> {
    if (!this.config.capabilities.includes("traces")) {
      return {
        id: "",
        actorId: ctx.actorId ?? null,
        tenantId: this.tenantOf(ctx),
        resourceType,
        resourceId,
        action,
        decision,
        correlationId: ctx.correlationId ?? null,
        at: this.iso(),
        metadata,
        createdAt: this.iso(),
        updatedAt: this.iso(),
      }
    }
    const audit = await this.adapter.audits.create({
      actorId: ctx.actorId ?? null,
      tenantId: this.tenantOf(ctx),
      resourceType,
      resourceId,
      action,
      decision,
      correlationId: ctx.correlationId ?? ctx.requestId ?? null,
      at: this.iso(),
      metadata: metadata ? sanitizeSecrets(metadata) as Record<string, unknown> : undefined,
    })
    await this.publish(eventsModule.WorkflowAuditRecorded, {
      eventId: crypto.randomUUID(),
      auditId: audit.id,
      resourceType,
      resourceId,
      action,
      decision,
    }, ctx)
    if (this.hooks.compliance?.evidence) {
      try {
        await this.hooks.compliance.evidence({
          resourceType,
          resourceId,
          action,
          decision,
          actorId: audit.actorId ?? null,
          tenantId: audit.tenantId ?? null,
          correlationId: audit.correlationId ?? null,
          metadata: audit.metadata,
        })
      } catch {
        // Compliance hook failures are observable by the host without corrupting the transition.
      }
    }
    return audit
  }
}

export function createWorkflowKernel(
  input: WorkflowModuleConfigInput | WorkflowModuleConfig = {},
  options: WorkflowKernelOptions = {},
): WorkflowKernel {
  const config = isResolvedConfig(input) ? input : resolveWorkflowConfig(input)
  if (options.validateSecrets !== false) validateWorkflowSecrets(config)
  const adapter = options.adapter ?? getWorkflowAdapter()
  return new WorkflowKernel(config, adapter, options.now, options.hooks)
}

/** Process-wide runtime consumed by handlers, controllers, MCP tools and CLI. */
export class WorkflowRuntime {
  private static _instance: WorkflowKernel | null = null

  static get current(): WorkflowKernel | null {
    return this._instance
  }

  static configure(input: WorkflowModuleConfigInput | WorkflowModuleConfig, options: WorkflowKernelOptions = {}): WorkflowKernel {
    const kernel = createWorkflowKernel(input, options)
    this._instance = kernel
    lastKernel = kernel
    return kernel
  }

  static use(kernel: WorkflowKernel): WorkflowKernel {
    this._instance = kernel
    lastKernel = kernel
    return kernel
  }

  static require(): WorkflowKernel {
    if (!this._instance) {
      throw new WorkflowError(WORKFLOW_ERRORS.ADAPTER_MISSING, {
        hint: "Montez WorkflowPlugin ou appelez WorkflowRuntime.configure() avant d'utiliser @raiton/workflow.",
      })
    }
    return this._instance
  }

  static reset(): void {
    this._instance = null
  }
}
