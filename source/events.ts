import {defineEvent, t} from "raiton/contracts"

const envelope = {
  eventId: t.string(),
  occurredAt: t.string(),
  tenantId: t.optional(t.string()),
  actorId: t.optional(t.string()),
  correlationId: t.optional(t.string()),
}

export const WorkflowInstallationCompleted = defineEvent({
  name: "workflow.installation.completed",
  version: 1,
  payload: t.object({
    ...envelope,
    capabilities: t.array(t.string()),
    adapter: t.string(),
  }),
})

export const WorkflowStarted = defineEvent({
  name: "workflow.started",
  version: 1,
  payload: t.object({
    ...envelope,
    capabilities: t.array(t.string()),
    adapter: t.string(),
  }),
})

export const WorkflowDefinitionPublished = defineEvent({
  name: "workflow.definition.published",
  version: 1,
  payload: t.object({
    ...envelope,
    name: t.string(),
    version: t.number(),
    checksum: t.string(),
  }),
})

export const WorkflowRunStarted = defineEvent({
  name: "workflow.run.started",
  version: 1,
  payload: t.object({
    ...envelope,
    runId: t.string(),
    workflowName: t.string(),
    definitionVersion: t.number(),
  }),
})

export const WorkflowStepCompleted = defineEvent({
  name: "workflow.step.completed",
  version: 1,
  payload: t.object({
    ...envelope,
    runId: t.string(),
    stepKey: t.string(),
    attempts: t.number(),
  }),
})

export const WorkflowStepFailed = defineEvent({
  name: "workflow.step.failed",
  version: 1,
  payload: t.object({
    ...envelope,
    runId: t.string(),
    stepKey: t.string(),
    code: t.string(),
    message: t.string(),
  }),
})

export const WorkflowRunWaiting = defineEvent({
  name: "workflow.run.waiting",
  version: 1,
  payload: t.object({
    ...envelope,
    runId: t.string(),
    stepKey: t.string(),
    reason: t.string(),
  }),
})

export const WorkflowRunCompleted = defineEvent({
  name: "workflow.run.completed",
  version: 1,
  payload: t.object({
    ...envelope,
    runId: t.string(),
    workflowName: t.string(),
    status: t.string(),
  }),
})

export const WorkflowRunFailed = defineEvent({
  name: "workflow.run.failed",
  version: 1,
  payload: t.object({
    ...envelope,
    runId: t.string(),
    workflowName: t.string(),
    code: t.string(),
    message: t.string(),
  }),
})

export const WorkflowRunBlocked = defineEvent({
  name: "workflow.run.blocked",
  version: 1,
  payload: t.object({
    ...envelope,
    runId: t.string(),
    stepKey: t.optional(t.string()),
    reason: t.string(),
  }),
})

export const WorkflowRunMigrated = defineEvent({
  name: "workflow.run.migrated",
  version: 1,
  payload: t.object({
    ...envelope,
    runId: t.string(),
    fromVersion: t.number(),
    toVersion: t.number(),
  }),
})

export const WorkflowCompensationCompleted = defineEvent({
  name: "workflow.compensation.completed",
  version: 1,
  payload: t.object({
    ...envelope,
    runId: t.string(),
    stepKey: t.string(),
    action: t.string(),
  }),
})

export const WorkflowCompensationFailed = defineEvent({
  name: "workflow.compensation.failed",
  version: 1,
  payload: t.object({
    ...envelope,
    runId: t.string(),
    stepKey: t.string(),
    action: t.string(),
    code: t.string(),
    message: t.string(),
  }),
})

export const WorkflowTimerScheduled = defineEvent({
  name: "workflow.timer.scheduled",
  version: 1,
  payload: t.object({
    ...envelope,
    key: t.string(),
    kind: t.string(),
    dueAt: t.string(),
    runId: t.optional(t.string()),
  }),
})

export const WorkflowTimerFired = defineEvent({
  name: "workflow.timer.fired",
  version: 1,
  payload: t.object({
    ...envelope,
    key: t.string(),
    kind: t.string(),
    runId: t.optional(t.string()),
  }),
})

export const WorkflowTaskCreated = defineEvent({
  name: "workflow.task.created",
  version: 1,
  payload: t.object({
    ...envelope,
    taskId: t.string(),
    runId: t.string(),
    stepKey: t.string(),
    title: t.string(),
  }),
})

export const WorkflowTaskCompleted = defineEvent({
  name: "workflow.task.completed",
  version: 1,
  payload: t.object({
    ...envelope,
    taskId: t.string(),
    runId: t.string(),
    stepKey: t.string(),
    decision: t.string(),
  }),
})

export const WorkflowTaskExpired = defineEvent({
  name: "workflow.task.expired",
  version: 1,
  payload: t.object({
    ...envelope,
    taskId: t.string(),
    runId: t.string(),
    stepKey: t.string(),
  }),
})

export const WorkflowSignalReceived = defineEvent({
  name: "workflow.signal.received",
  version: 1,
  payload: t.object({
    ...envelope,
    runId: t.string(),
    name: t.string(),
    signalId: t.string(),
  }),
})

export const WorkflowTraceRecorded = defineEvent({
  name: "workflow.trace.recorded",
  version: 1,
  payload: t.object({
    ...envelope,
    runId: t.string(),
    type: t.string(),
    seq: t.number(),
  }),
})

export const WorkflowAuditRecorded = defineEvent({
  name: "workflow.audit.recorded",
  version: 1,
  payload: t.object({
    ...envelope,
    auditId: t.string(),
    resourceType: t.string(),
    resourceId: t.string(),
    action: t.string(),
    decision: t.string(),
  }),
})

export const WORKFLOW_EVENTS = {
  InstallationCompleted: WorkflowInstallationCompleted,
  Started: WorkflowStarted,
  DefinitionPublished: WorkflowDefinitionPublished,
  RunStarted: WorkflowRunStarted,
  StepCompleted: WorkflowStepCompleted,
  StepFailed: WorkflowStepFailed,
  RunWaiting: WorkflowRunWaiting,
  RunCompleted: WorkflowRunCompleted,
  RunFailed: WorkflowRunFailed,
  RunBlocked: WorkflowRunBlocked,
  RunMigrated: WorkflowRunMigrated,
  CompensationCompleted: WorkflowCompensationCompleted,
  CompensationFailed: WorkflowCompensationFailed,
  TimerScheduled: WorkflowTimerScheduled,
  TimerFired: WorkflowTimerFired,
  TaskCreated: WorkflowTaskCreated,
  TaskCompleted: WorkflowTaskCompleted,
  TaskExpired: WorkflowTaskExpired,
  SignalReceived: WorkflowSignalReceived,
  TraceRecorded: WorkflowTraceRecorded,
  AuditRecorded: WorkflowAuditRecorded,
} as const

export interface PublishedWorkflowEvent {
  name: string
  version: number
  occurredAt: string
  payload: Record<string, unknown>
  metadata: {
    actorId?: string | null
    tenantId?: string | null
    correlationId?: string | null
  }
}

type EventListener = (event: PublishedWorkflowEvent) => void | Promise<void>

/**
 * Lifecycle event publisher. It publishes typed, timestamped envelopes to
 * local subscribers and never fails when no listener is registered. An
 * optional host publisher (for example Raiton's EventBus) receives the same
 * contract definition and payload.
 */
export class WorkflowEventPublisher {
  private readonly listeners = new Set<EventListener>()
  private readonly history: PublishedWorkflowEvent[] = []
  private host?: (definition: any, payload: any, metadata: any) => Promise<unknown>

  constructor(host?: (definition: any, payload: any, metadata: any) => Promise<unknown>) {
    this.host = host
  }

  setHost(host: ((definition: any, payload: any, metadata: any) => Promise<unknown>) | undefined): this {
    this.host = host
    return this
  }

  on(listener: EventListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  published(): PublishedWorkflowEvent[] {
    return this.history.map(event => structuredClone(event))
  }

  async publish(
    definition: {name: string; version?: number},
    payload: Record<string, unknown>,
    metadata: {actorId?: string | null; tenantId?: string | null; correlationId?: string | null} = {},
  ): Promise<PublishedWorkflowEvent> {
    const event: PublishedWorkflowEvent = {
      name: definition.name,
      version: definition.version ?? 1,
      occurredAt: new Date().toISOString(),
      payload: sanitizeSecrets({...payload, occurredAt: new Date().toISOString()}),
      metadata: {...metadata},
    }
    this.history.push(event)
    for (const listener of this.listeners) {
      try {
        await listener(event)
      } catch {
        // A failing consumer never breaks the workflow transition.
      }
    }
    if (this.host) {
      try {
        await this.host(definition, event.payload, metadata)
      } catch {
        // The host bus outage is retried by the host; local consistency remains.
      }
    }
    return event
  }
}

const SECRET_KEY = /pass(word)?|token|secret|pin|api[-_]?key|authorization|cookie|credential/i

export function sanitizeSecrets<T>(value: T): T {
  if (value === null || value === undefined) return value
  if (Array.isArray(value)) return value.map(item => sanitizeSecrets(item)) as unknown as T
  if (typeof value !== "object") return value
  const output: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEY.test(key)) output[key] = "[redacted]"
    else output[key] = sanitizeSecrets(entry)
  }
  return output as T
}
