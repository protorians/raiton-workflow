import crypto from "node:crypto"
import type {TimerKind, TimerRecord, WorkflowOperationContext} from "../types.ts"
import type {WorkflowKernel} from "../kernel.ts"
import {WORKFLOW_ERRORS, WorkflowError} from "../errors.ts"

export interface ScheduleTimerInput {
  key: string
  dueAt: string
  kind?: TimerKind
  runId?: string | null
  stepKey?: string | null
  taskId?: string | null
  payload?: Record<string, unknown>
  tenantId?: string | null
}

export class TimersService {
  constructor(private readonly kernel: WorkflowKernel) {}

  assertEnabled(): void {
    if (!this.kernel.config.capabilities.includes("timers")) {
      throw new WorkflowError(WORKFLOW_ERRORS.CAPABILITY_DISABLED, {capability: "timers"})
    }
  }

  async schedule(input: ScheduleTimerInput, ctx: WorkflowOperationContext = {}): Promise<TimerRecord> {
    this.assertEnabled()
    if (!input.key || !input.dueAt || Number.isNaN(Date.parse(input.dueAt))) {
      throw new WorkflowError(WORKFLOW_ERRORS.VALIDATION_FAILED, {
        issues: ["key et dueAt (date ISO valide) sont requis."],
      })
    }
    const existing = await this.kernel.adapter.timers.findOne({key: input.key})
    if (existing) {
      if (existing.dueAt === input.dueAt && (existing.runId ?? null) === (input.runId ?? null)) return existing
      throw new WorkflowError(WORKFLOW_ERRORS.TIMER_CONFLICT, {key: input.key, existingId: existing.id})
    }
    const timer = await this.kernel.adapter.timers.create({
      key: input.key,
      kind: input.kind ?? "delay",
      status: "pending",
      dueAt: input.dueAt,
      runId: input.runId ?? null,
      stepKey: input.stepKey ?? null,
      taskId: input.taskId ?? null,
      payload: input.payload,
      attempts: 0,
      firedAt: null,
      cancelledAt: null,
      tenantId: this.kernel.tenantOf({...ctx, tenantId: input.tenantId ?? ctx.tenantId}),
    })
    if (timer.runId) {
      const run = await this.kernel.adapter.runs.findById(timer.runId)
      if (run) {
        await this.kernel.recordTrace(run, "timer.scheduled", {
          key: timer.key,
          kind: timer.kind,
          dueAt: timer.dueAt,
          stepKey: timer.stepKey ?? undefined,
        }, ctx)
      }
    }
    await this.kernel.recordAudit("timer", timer.id, "schedule", "allowed", ctx, {key: timer.key, dueAt: timer.dueAt})
    await this.kernel.publish(this.kernel.eventsModule.WorkflowTimerScheduled, {
      eventId: crypto.randomUUID(),
      key: timer.key,
      kind: timer.kind,
      dueAt: timer.dueAt,
      runId: timer.runId ?? undefined,
    }, ctx)
    return timer
  }

  async cancel(keyOrId: string, ctx: WorkflowOperationContext = {}): Promise<TimerRecord> {
    this.assertEnabled()
    const timer = await this.kernel.adapter.timers.findById(keyOrId)
      ?? await this.kernel.adapter.timers.findOne({key: keyOrId})
    if (!timer || (timer.tenantId ?? null) !== this.kernel.tenantOf(ctx)) {
      throw new WorkflowError(WORKFLOW_ERRORS.TIMER_NOT_FOUND, {key: keyOrId})
    }
    if (timer.status !== "pending") return timer
    const cancelled = (await this.kernel.adapter.timers.update(timer.id, {
      status: "cancelled",
      cancelledAt: this.kernel.iso(),
    }))!
    if (cancelled.runId) {
      const run = await this.kernel.adapter.runs.findById(cancelled.runId)
      if (run) await this.kernel.recordTrace(run, "timer.cancelled", {key: cancelled.key}, ctx)
    }
    await this.kernel.recordAudit("timer", cancelled.id, "cancel", "allowed", ctx, {key: cancelled.key})
    return cancelled
  }

  async cancelWhenEnabled(key: string, ctx: WorkflowOperationContext = {}): Promise<TimerRecord | null> {
    if (!this.kernel.config.capabilities.includes("timers")) return null
    const timer = await this.kernel.adapter.timers.findOne({key})
    if (!timer || timer.status !== "pending") return timer
    try {
      return await this.cancel(timer.id, ctx)
    } catch (error) {
      if (error instanceof WorkflowError && error.code === WORKFLOW_ERRORS.TIMER_NOT_FOUND.code) return null
      throw error
    }
  }

  async list(filter: Partial<TimerRecord> = {}, ctx: WorkflowOperationContext = {}): Promise<TimerRecord[]> {
    this.assertEnabled()
    return this.kernel.adapter.timers.findMany({
      ...filter,
      tenantId: this.kernel.tenantOf(ctx),
    }, {orderBy: "dueAt", order: "asc"})
  }

  /**
   * Fire every due pending timer exactly once. A timer is marked fired before
   * its callback runs, so a crash or replay never triggers it twice.
   */
  async processDue(at?: number | string): Promise<TimerRecord[]> {
    this.assertEnabled()
    const now = typeof at === "number" ? at : at ? Date.parse(at) : this.kernel.now()
    const nowIso = new Date(now).toISOString()
    const pending = await this.kernel.adapter.timers.findMany({status: "pending"})
    const due = pending
      .filter(timer => Date.parse(timer.dueAt) <= now)
      .sort((left, right) => left.dueAt.localeCompare(right.dueAt))
    const fired: TimerRecord[] = []
    for (const candidate of due) {
      const fresh = await this.kernel.adapter.timers.findById(candidate.id)
      if (!fresh || fresh.status !== "pending") continue
      const timer = (await this.kernel.adapter.timers.update(fresh.id, {
        status: "fired",
        firedAt: nowIso,
        attempts: fresh.attempts + 1,
      }))!
      fired.push(timer)
      await this.handleFired(timer, {tenantId: timer.tenantId ?? null})
    }
    return fired
  }

  private async handleFired(timer: TimerRecord, ctx: WorkflowOperationContext): Promise<void> {
    const run = timer.runId ? await this.kernel.adapter.runs.findById(timer.runId) : null
    if (run) {
      await this.kernel.recordTrace(run, "timer.fired", {
        key: timer.key,
        kind: timer.kind,
        stepKey: timer.stepKey ?? undefined,
      }, ctx)
    }
    await this.kernel.recordAudit("timer", timer.id, "fire", "allowed", ctx, {key: timer.key})
    await this.kernel.publish(this.kernel.eventsModule.WorkflowTimerFired, {
      eventId: crypto.randomUUID(),
      key: timer.key,
      kind: timer.kind,
      runId: timer.runId ?? undefined,
    }, ctx)
    if (timer.taskId) {
      await this.kernel.tasks.expireTask(timer.taskId, ctx)
      return
    }
    if (!run) return
    if (run.status === "cancelled" || run.status === "completed" || run.status === "failed" || run.status === "compensated") return
    if (timer.stepKey && this.kernel.config.capabilities.includes("sagas")) {
      const step = await this.kernel.adapter.steps.findOne({runId: run.id, key: timer.stepKey})
      if (step && step.status === "waiting" && step.type === "timer") {
        const updated = (await this.kernel.adapter.steps.update(step.id, {
          status: "completed",
          output: timer.payload ?? {fired: true, timerKey: timer.key},
          finishedAt: this.kernel.iso(),
        }))!
        const context = {
          ...run.context,
          results: {
            ...((run.context.results as Record<string, unknown>) ?? {}),
            [step.key]: updated.output,
          },
        }
        await this.kernel.adapter.runs.update(run.id, {context})
        await this.kernel.recordTrace(run, "step.completed", {
          stepKey: step.key,
          output: updated.output,
        }, ctx)
        await this.kernel.publish(this.kernel.eventsModule.WorkflowStepCompleted, {
          eventId: crypto.randomUUID(),
          runId: run.id,
          stepKey: step.key,
          attempts: step.attempts,
        }, ctx)
        await this.kernel.sagas.executeRun(run.id, ctx)
        return
      }
    }
    await this.kernel.sagas.executeRun(run.id, ctx)
  }
}
