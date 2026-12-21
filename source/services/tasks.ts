import crypto from "node:crypto"
import type {
  HumanTask,
  HumanTaskDecision,
  HumanTaskDefinition,
  WorkflowOperationContext,
  WorkflowRun,
  WorkflowStepDefinition,
} from "../types.ts"
import type {WorkflowKernel} from "../kernel.ts"
import {WORKFLOW_ERRORS, WorkflowError} from "../errors.ts"

export class HumanTasksService {
  constructor(private readonly kernel: WorkflowKernel) {}

  assertEnabled(): void {
    if (!this.kernel.config.capabilities.includes("human-tasks")) {
      throw new WorkflowError(WORKFLOW_ERRORS.CAPABILITY_DISABLED, {capability: "human-tasks"})
    }
  }

  private async assertTaskAccess(task: HumanTask, ctx: WorkflowOperationContext): Promise<void> {
    if ((task.tenantId ?? null) !== this.kernel.tenantOf(ctx)) {
      throw new WorkflowError(WORKFLOW_ERRORS.TASK_NOT_FOUND, {taskId: task.id})
    }
  }

  async createForStep(run: WorkflowRun, stepKey: string, definition: HumanTaskDefinition, ctx: WorkflowOperationContext): Promise<HumanTask> {
    this.assertEnabled()
    const existing = await this.kernel.adapter.tasks.findOne({
      runId: run.id,
      stepKey,
      tenantId: run.tenantId ?? null,
    })
    if (existing && !["expired", "cancelled"].includes(existing.status)) return existing
    const now = this.kernel.now()
    const dueAt = definition.dueAt ?? new Date(now + (definition.dueInSeconds ?? this.kernel.config.tasks.defaultDueSeconds) * 1000).toISOString()
    const assigned = Boolean(definition.assignee || definition.role || definition.queue)
    const task = await this.kernel.adapter.tasks.create({
      runId: run.id,
      stepKey,
      title: definition.title,
      description: definition.description ?? null,
      form: definition.form ?? null,
      assignee: definition.assignee ?? null,
      role: definition.role ?? null,
      queue: definition.queue ?? null,
      status: assigned ? "assigned" : "pending",
      dueAt,
      escalation: definition.escalation ?? null,
      escalationCount: 0,
      decision: null,
      decidedBy: null,
      decidedAt: null,
      expiredAt: null,
      tenantId: run.tenantId ?? null,
    })
    await this.kernel.recordTrace(run, "task.created", {
      taskId: task.id,
      stepKey,
      title: task.title,
      dueAt,
      assignee: task.assignee ?? undefined,
      role: task.role ?? undefined,
      queue: task.queue ?? undefined,
    }, ctx)
    await this.kernel.recordAudit("task", task.id, "create", "allowed", ctx, {runId: run.id, stepKey})
    await this.kernel.publish(this.kernel.eventsModule.WorkflowTaskCreated, {
      eventId: crypto.randomUUID(),
      taskId: task.id,
      runId: run.id,
      stepKey,
      title: task.title,
    }, ctx)
    if (this.kernel.config.capabilities.includes("timers")) {
      await this.kernel.timers.schedule({
        key: `${run.id}:${stepKey}:task-due`,
        kind: "deadline",
        dueAt,
        runId: run.id,
        stepKey,
        taskId: task.id,
        tenantId: run.tenantId ?? null,
      }, ctx)
    }
    return task
  }

  async get(taskId: string, ctx: WorkflowOperationContext = {}): Promise<HumanTask> {
    this.assertEnabled()
    const task = await this.kernel.adapter.tasks.findById(taskId)
    if (!task) throw new WorkflowError(WORKFLOW_ERRORS.TASK_NOT_FOUND, {taskId})
    await this.assertTaskAccess(task, ctx)
    return task
  }

  async list(filter: Partial<HumanTask> = {}, ctx: WorkflowOperationContext = {}): Promise<HumanTask[]> {
    this.assertEnabled()
    return this.kernel.adapter.tasks.findMany({
      ...filter,
      tenantId: this.kernel.tenantOf(ctx),
    }, {orderBy: "createdAt", order: "asc"})
  }

  async assign(taskId: string, assignee: string, ctx: WorkflowOperationContext = {}): Promise<HumanTask> {
    this.assertEnabled()
    if (!assignee) throw new WorkflowError(WORKFLOW_ERRORS.VALIDATION_FAILED, {issues: ["assignee requis."]})
    const task = await this.get(taskId, ctx)
    if (["completed", "expired", "cancelled"].includes(task.status)) {
      throw new WorkflowError(WORKFLOW_ERRORS.TASK_ALREADY_DECIDED, {taskId, status: task.status})
    }
    const updated = (await this.kernel.adapter.tasks.update(task.id, {
      assignee,
      status: "assigned",
    }))!
    const run = await this.kernel.adapter.runs.findById(task.runId)
    if (run) {
      await this.kernel.recordTrace(run, "task.assigned", {taskId: task.id, assignee}, ctx)
    }
    await this.kernel.recordAudit("task", task.id, "assign", "allowed", ctx, {assignee})
    return updated
  }

  async decide(taskId: string, rawDecision: HumanTaskDecision, ctx: WorkflowOperationContext = {}): Promise<HumanTask> {
    this.assertEnabled()
    if (!rawDecision || typeof rawDecision.decision !== "string" || !rawDecision.decision.trim()) {
      throw new WorkflowError(WORKFLOW_ERRORS.VALIDATION_FAILED, {issues: ["decision.decision est requis."]})
    }
    const task = await this.get(taskId, ctx)
    if (task.status === "completed") {
      if (task.decision?.decision === rawDecision.decision && JSON.stringify(task.decision.output) === JSON.stringify(rawDecision.output)) {
        return task
      }
      throw new WorkflowError(WORKFLOW_ERRORS.TASK_ALREADY_DECIDED, {taskId, decision: task.decision?.decision})
    }
    if (task.status === "expired") throw new WorkflowError(WORKFLOW_ERRORS.TASK_EXPIRED, {taskId})
    if (task.status === "cancelled") throw new WorkflowError(WORKFLOW_ERRORS.RUN_NOT_ACTIVE, {taskId, status: task.status})

    const run = await this.kernel.sagas.getRun(task.runId, ctx)
    const updated = (await this.kernel.adapter.tasks.update(task.id, {
      status: "completed",
      decision: rawDecision,
      decidedBy: ctx.actorId ?? "system",
      decidedAt: this.kernel.iso(),
    }))!
    await this.kernel.timers.cancelWhenEnabled(`${run.id}:${task.stepKey}:task-due`, ctx)
    await this.kernel.recordTrace(run, "task.completed", {
      taskId: task.id,
      stepKey: task.stepKey,
      decision: rawDecision.decision,
      decidedBy: updated.decidedBy ?? undefined,
    }, ctx)
    await this.kernel.recordAudit("task", task.id, "decide", "allowed", ctx, {
      decision: rawDecision.decision,
      runId: run.id,
    })
    await this.kernel.publish(this.kernel.eventsModule.WorkflowTaskCompleted, {
      eventId: crypto.randomUUID(),
      taskId: task.id,
      runId: run.id,
      stepKey: task.stepKey,
      decision: rawDecision.decision,
    }, ctx)
    const step = await this.kernel.adapter.steps.findOne({runId: run.id, key: task.stepKey})
    if (step) {
      const output = rawDecision.output !== undefined ? rawDecision.output : {
        decision: rawDecision.decision,
        decidedBy: updated.decidedBy,
        decidedAt: updated.decidedAt,
      }
      await this.kernel.adapter.steps.update(step.id, {
        status: "completed",
        output,
        finishedAt: this.kernel.iso(),
      })
      const context = {
        ...run.context,
        results: {
          ...((run.context.results as Record<string, unknown>) ?? {}),
          [step.key]: output,
        },
      }
      await this.kernel.adapter.runs.update(run.id, {context})
      await this.kernel.recordTrace(run, "step.completed", {stepKey: step.key, output}, ctx)
      await this.kernel.publish(this.kernel.eventsModule.WorkflowStepCompleted, {
        eventId: crypto.randomUUID(),
        runId: run.id,
        stepKey: step.key,
        attempts: step.attempts,
      }, ctx)
    }
    await this.kernel.sagas.executeRun(run.id, ctx)
    return updated
  }

  async expireTask(taskId: string, ctx: WorkflowOperationContext = {}): Promise<HumanTask | null> {
    const task = await this.kernel.adapter.tasks.findById(taskId)
    if (!task) return null
    if (task.status !== "pending" && task.status !== "assigned") return task
    const run = await this.kernel.adapter.runs.findById(task.runId)
    if (!run) return task
    const now = this.kernel.iso()
    const maxEscalations = this.kernel.config.tasks.maxEscalations
    if (task.escalation?.type === "reassign" && task.escalationCount < maxEscalations) {
      const delayMs = (task.escalation.afterSeconds ?? 3600) * 1000
      const dueAt = new Date(this.kernel.now() + delayMs).toISOString()
      const next = (await this.kernel.adapter.tasks.update(task.id, {
        status: task.escalation.assignee || task.escalation.role || task.escalation.queue || task.assignee ? "assigned" : "pending",
        assignee: task.escalation.assignee ?? task.assignee ?? null,
        role: task.escalation.role ?? task.role ?? null,
        queue: task.escalation.queue ?? task.queue ?? null,
        dueAt,
        escalationCount: task.escalationCount + 1,
        expiredAt: now,
      }))!
      await this.kernel.recordTrace(run, "task.expired", {taskId: task.id, stepKey: task.stepKey}, ctx)
      await this.kernel.recordTrace(run, "task.escalated", {
        taskId: task.id,
        stepKey: task.stepKey,
        escalation: task.escalation,
        escalationCount: next.escalationCount,
        dueAt,
      }, ctx)
      await this.kernel.recordAudit("task", task.id, "escalate", "allowed", ctx, {
        type: "reassign",
        escalationCount: next.escalationCount,
      })
      await this.kernel.publish(this.kernel.eventsModule.WorkflowTaskExpired, {
        eventId: crypto.randomUUID(),
        taskId: task.id,
        runId: run.id,
        stepKey: task.stepKey,
      }, ctx)
      if (this.kernel.config.capabilities.includes("timers")) {
        await this.kernel.timers.schedule({
          key: `${run.id}:${task.stepKey}:task-due:${next.escalationCount}`,
          kind: "reminder",
          dueAt,
          runId: run.id,
          stepKey: task.stepKey,
          taskId: task.id,
          tenantId: run.tenantId ?? null,
        }, ctx)
      }
      return next
    }

    const expired = (await this.kernel.adapter.tasks.update(task.id, {
      status: "expired",
      expiredAt: now,
    }))!
    await this.kernel.recordTrace(run, "task.expired", {taskId: task.id, stepKey: task.stepKey}, ctx)
    await this.kernel.recordAudit("task", task.id, "expire", "allowed", ctx, {
      escalation: task.escalation ?? null,
    })
    await this.kernel.publish(this.kernel.eventsModule.WorkflowTaskExpired, {
      eventId: crypto.randomUUID(),
      taskId: task.id,
      runId: run.id,
      stepKey: task.stepKey,
    }, ctx)
    if (task.escalation?.type === "cancel") {
      await this.kernel.sagas.cancel(run.id, `Tâche "${task.title}" expirée`, ctx)
    } else {
      const blocked = (await this.kernel.adapter.runs.update(run.id, {
        status: "blocked",
        error: {
          code: WORKFLOW_ERRORS.TASK_EXPIRED.code,
          message: `Tâche "${task.title}" expirée sans escalade.`,
        },
        finishedAt: null,
      }))!
      await this.kernel.recordTrace(blocked, "workflow.blocked", {
        stepKey: task.stepKey,
        reason: "task.expired",
      }, ctx)
      await this.kernel.recordAudit("run", run.id, "blocked", "allowed", ctx, {reason: "task.expired"})
      await this.kernel.publish(this.kernel.eventsModule.WorkflowRunBlocked, {
        eventId: crypto.randomUUID(),
        runId: run.id,
        stepKey: task.stepKey,
        reason: "task.expired",
      }, ctx)
    }
    return expired
  }
}

export function assertTaskDefinition(definition: WorkflowStepDefinition): asserts definition is WorkflowStepDefinition & {task: HumanTaskDefinition} {
  if (!definition.task?.title) {
    throw new WorkflowError(WORKFLOW_ERRORS.DEFINITION_INVALID, {issues: ["task.title est requis."]})
  }
}
