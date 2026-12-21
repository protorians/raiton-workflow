import crypto from "node:crypto"
import type {
  Compensation,
  ErrorPolicy,
  HumanTaskDecision,
  RunStatus,
  SignalRecord,
  StepHandler,
  WorkflowDefinition,
  WorkflowOperationContext,
  WorkflowRun,
  WorkflowStep,
  WorkflowStepDefinition,
  WorkflowVersion,
} from "../types.ts"
import type {WorkflowKernel} from "../kernel.ts"
import {WORKFLOW_ERRORS, WorkflowError} from "../errors.ts"
import {sanitizeSecrets} from "../events.ts"

const TERMINAL: RunStatus[] = ["completed", "failed", "compensated", "cancelled"]
const ACTIVE: RunStatus[] = ["pending", "running", "waiting", "compensating", "blocked"]

interface NormalizedError {
  code: string
  message: string
  details?: Record<string, unknown>
}

function normalizeError(error: unknown): NormalizedError {
  if (error instanceof WorkflowError) {
    return {code: error.code, message: error.message, ...(error.details ? {details: error.details} : {})}
  }
  const candidate = error as any
  return {
    code: typeof candidate?.code === "string" ? candidate.code : "WORKFLOW_STEP_FAILED",
    message: candidate?.message ? String(candidate.message) : String(error),
  }
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise(resolve => setTimeout(resolve, ms))
}

export interface StartOptions {
  version?: number
  idempotencyKey?: string
  correlationId?: string
}

export interface RunInspection {
  run: WorkflowRun
  steps: WorkflowStep[]
  compensations: Compensation[]
  trace: Awaited<ReturnType<WorkflowKernel["traces"]["list"]>>
  tasks: Awaited<ReturnType<WorkflowKernel["adapter"]["tasks"]["findMany"]>>
}

export class SagasService {
  constructor(private readonly kernel: WorkflowKernel) {}

  private assertEnabled(): void {
    this.kernel.assertCapability("sagas")
  }

  private tenantOf(ctx: WorkflowOperationContext): string | null {
    return this.kernel.tenantOf(ctx)
  }

  async start(
    workflowName: string,
    input: unknown,
    ctx: WorkflowOperationContext = {},
    options: StartOptions = {},
  ): Promise<WorkflowRun> {
    this.assertEnabled()
    const tenantId = this.tenantOf(ctx)
    if (options.idempotencyKey) {
      const existing = await this.kernel.adapter.runs.findOne({
        idempotencyKey: options.idempotencyKey,
        workflowName,
        tenantId,
      })
      if (existing) return existing
    }
    const definitionOrVersion = await this.kernel.versioning.getDefinition(workflowName, {
      ...(options.version !== undefined ? {version: options.version} : {}),
      tenantId,
    })
    const version = "version" in definitionOrVersion && "checksum" in definitionOrVersion && "definitionId" in definitionOrVersion
      ? definitionOrVersion as WorkflowVersion
      : await this.kernel.adapter.versions.findOne({
        name: workflowName,
        version: definitionOrVersion.version,
        tenantId,
      })
    if (!version) {
      throw new WorkflowError(WORKFLOW_ERRORS.VERSION_NOT_FOUND, {name: workflowName, version: definitionOrVersion.version})
    }
    await this.assertQuota(tenantId)
    const now = this.kernel.now()
    const activeCount = (await this.kernel.adapter.runs.findMany({tenantId})).filter(run => ACTIVE.includes(run.status)).length
    if (activeCount >= this.kernel.config.quotas.maxActiveRuns) {
      throw new WorkflowError(WORKFLOW_ERRORS.RUN_LIMIT, {scope: "global", limit: this.kernel.config.quotas.maxActiveRuns})
    }
    const run = await this.kernel.adapter.runs.create({
      workflowName,
      definitionId: version.definitionId,
      definitionVersion: version.version,
      status: "pending",
      input: sanitizeSecrets(input),
      context: {results: {}},
      currentStep: null,
      currentStepIndex: 0,
      error: null,
      actorId: ctx.actorId ?? null,
      correlationId: ctx.correlationId ?? options.correlationId ?? null,
      startedAt: this.kernel.iso(now),
      finishedAt: null,
      deadlineAt: new Date(now + version.policies.maxDurationSeconds * 1000).toISOString(),
      idempotencyKey: options.idempotencyKey ?? null,
      tenantId,
    })
    for (const stepDefinition of version.steps) {
      await this.kernel.adapter.steps.create({
        runId: run.id,
        key: stepDefinition.key,
        name: stepDefinition.name ?? stepDefinition.key,
        index: version.steps.indexOf(stepDefinition),
        type: stepDefinition.type ?? "action",
        status: "pending",
        input: stepDefinition.input,
        output: undefined,
        error: null,
        attempts: 0,
        idempotencyKey: `${run.id}:${stepDefinition.key}:action`,
        startedAt: null,
        finishedAt: null,
        tenantId,
      })
    }
    await this.kernel.recordTrace(run, "workflow.started", {
      workflowName,
      version: version.version,
      input: sanitizeSecrets(input),
    }, {...ctx, tenantId})
    await this.kernel.recordAudit("run", run.id, "start", "allowed", {...ctx, tenantId}, {
      workflowName,
      version: version.version,
    })
    await this.kernel.publish(this.kernel.eventsModule.WorkflowRunStarted, {
      eventId: crypto.randomUUID(),
      runId: run.id,
      workflowName,
      definitionVersion: version.version,
    }, {...ctx, tenantId})
    await this.executeRun(run.id, {...ctx, tenantId})
    return (await this.kernel.adapter.runs.findById(run.id))!
  }

  private async assertQuota(tenantId: string | null): Promise<void> {
    const limit = this.kernel.config.quotas.maxActiveRunsPerTenant
    if (limit === null || limit === undefined) return
    const runs = await this.kernel.adapter.runs.findMany({tenantId})
    const count = runs.filter(run => ACTIVE.includes(run.status)).length
    if (count >= limit) {
      throw new WorkflowError(WORKFLOW_ERRORS.RUN_LIMIT, {scope: "tenant", limit, tenantId})
    }
  }

  async getRun(runId: string, ctx: WorkflowOperationContext = {}): Promise<WorkflowRun> {
    this.assertEnabled()
    const tenantId = this.tenantOf(ctx)
    const run = await this.kernel.adapter.runs.findById(runId)
    if (!run || (run.tenantId ?? null) !== tenantId) {
      throw new WorkflowError(WORKFLOW_ERRORS.RUN_NOT_FOUND, {runId})
    }
    return run
  }

  async listRuns(
    filter: Partial<Pick<WorkflowRun, "workflowName" | "status">> = {},
    ctx: WorkflowOperationContext = {},
  ): Promise<WorkflowRun[]> {
    this.assertEnabled()
    const runs = await this.kernel.adapter.runs.findMany({
      ...filter,
      tenantId: this.tenantOf(ctx),
    })
    return runs.sort((left, right) => right.createdAt.localeCompare(left.createdAt))
  }

  async inspect(runId: string, ctx: WorkflowOperationContext = {}): Promise<RunInspection> {
    this.assertEnabled()
    const run = await this.getRun(runId, ctx)
    const [steps, compensations, tasks] = await Promise.all([
      this.kernel.adapter.steps.findMany({runId: run.id, tenantId: run.tenantId ?? null}),
      this.kernel.adapter.compensations.findMany({runId: run.id, tenantId: run.tenantId ?? null}),
      this.kernel.config.capabilities.includes("human-tasks")
        ? this.kernel.adapter.tasks.findMany({runId: run.id, tenantId: run.tenantId ?? null})
        : Promise.resolve([]),
    ])
    const trace = this.kernel.config.capabilities.includes("traces")
      ? await this.kernel.traces.list(run.id, ctx)
      : []
    return {
      run,
      steps: steps.sort((left, right) => left.index - right.index),
      compensations: compensations.sort((left, right) => left.order - right.order),
      trace,
      tasks,
    }
  }

  private async versionFor(run: WorkflowRun): Promise<WorkflowVersion> {
    const version = await this.kernel.adapter.versions.findOne({
      name: run.workflowName,
      version: run.definitionVersion,
      tenantId: run.tenantId ?? null,
    })
    if (!version) {
      throw new WorkflowError(WORKFLOW_ERRORS.VERSION_NOT_FOUND, {
        name: run.workflowName,
        version: run.definitionVersion,
      })
    }
    return version
  }

  /**
   * Execute a run until it completes, waits or fails. Safe to call repeatedly:
   * completed steps are skipped and handler outputs are deduplicated by
   * idempotency key.
   */
  async executeRun(runId: string, ctx: WorkflowOperationContext = {}): Promise<WorkflowRun> {
    this.assertEnabled()
    let run = await this.kernel.adapter.runs.findById(runId)
    if (!run) throw new WorkflowError(WORKFLOW_ERRORS.RUN_NOT_FOUND, {runId})
    if (TERMINAL.includes(run.status)) return run
    const version = await this.versionFor(run)
    const runCtx: WorkflowOperationContext = {
      actorId: ctx.actorId ?? run.actorId ?? null,
      tenantId: run.tenantId ?? null,
      correlationId: ctx.correlationId ?? run.correlationId ?? null,
    }
    if (run.status === "pending" || run.status === "waiting") {
      run = (await this.kernel.adapter.runs.update(run.id, {status: "running"}))!
    }
    let iterations = 0
    while (iterations < version.policies.maxSteps) {
      iterations += 1
      run = (await this.kernel.adapter.runs.findById(run.id))!
      if (TERMINAL.includes(run.status)) return run
      if (run.deadlineAt && Date.parse(run.deadlineAt) <= this.kernel.now()) {
        const error: NormalizedError = {code: WORKFLOW_ERRORS.MAX_DURATION.code, message: WORKFLOW_ERRORS.MAX_DURATION.message}
        return this.failWithPolicy(run, version, error, run.currentStep ?? "timeout", runCtx)
      }
      const steps = (await this.kernel.adapter.steps.findMany({runId: run.id, tenantId: run.tenantId ?? null}))
        .sort((left, right) => left.index - right.index)
      const currentIndex: number = run.currentStepIndex ?? 0
      if (currentIndex >= version.steps.length) {
        return this.completeRun(run, runCtx)
      }
      const stepDefinition = version.steps[currentIndex]
      const step = steps.find(candidate => candidate.key === stepDefinition.key)
      if (!step) {
        return this.failWithPolicy(run, version, {
          code: WORKFLOW_ERRORS.STEP_NOT_FOUND.code,
          message: `Étape "${stepDefinition.key}" absente de l'exécution.`,
        }, stepDefinition.key, runCtx)
      }
      if (["completed", "skipped", "compensated"].includes(step.status)) {
        run = (await this.kernel.adapter.runs.update(run.id, {currentStepIndex: currentIndex + 1}))!
        continue
      }

      if (step.status === "waiting") {
        const continuation = await this.checkWaiting(run, step, stepDefinition, runCtx)
        if (continuation === "completed") {
          run = (await this.kernel.adapter.runs.update(run.id, {currentStepIndex: currentIndex + 1}))!
          continue
        }
        if (continuation === "cancelled") {
          return (await this.kernel.adapter.runs.findById(run.id))!
        }
        run = (await this.kernel.adapter.runs.update(run.id, {
          status: "waiting",
          currentStep: step.key,
          currentStepIndex: currentIndex,
        }))!
        return run
      }

      const type = stepDefinition.type ?? "action"
      if (type === "human-task") {
        if (!this.kernel.config.capabilities.includes("human-tasks")) {
          throw new WorkflowError(WORKFLOW_ERRORS.CAPABILITY_DISABLED, {capability: "human-tasks"})
        }
        if (!stepDefinition.task?.title) {
          throw new WorkflowError(WORKFLOW_ERRORS.DEFINITION_INVALID, {issues: ["task.title est requis."]})
        }
        await this.kernel.tasks.createForStep(run, step.key, stepDefinition.task, runCtx)
        const waiting = (await this.kernel.adapter.steps.update(step.id, {status: "waiting", startedAt: this.kernel.iso()}))!
        run = (await this.kernel.adapter.runs.update(run.id, {
          status: "waiting",
          currentStep: step.key,
          currentStepIndex: currentIndex,
        }))!
        await this.kernel.recordTrace(run, "step.waiting", {stepKey: step.key, reason: "human-task"}, runCtx)
        await this.kernel.recordTrace(run, "workflow.waiting", {stepKey: step.key, reason: "human-task"}, runCtx)
        await this.kernel.publish(this.kernel.eventsModule.WorkflowRunWaiting, {
          eventId: crypto.randomUUID(),
          runId: run.id,
          stepKey: waiting.key,
          reason: "human-task",
        }, runCtx)
        return run
      }

      if (type === "timer") {
        if (!this.kernel.config.capabilities.includes("timers")) {
          throw new WorkflowError(WORKFLOW_ERRORS.CAPABILITY_DISABLED, {capability: "timers"})
        }
        const definition = stepDefinition.timer ?? {}
        const dueAt = definition.dueAt ?? new Date(this.kernel.now() + (definition.delaySeconds ?? 0) * 1000).toISOString()
        const timerKey = definition.key ? `${run.id}:${definition.key}` : `${run.id}:${step.key}:timer`
        await this.kernel.timers.schedule({
          key: timerKey,
          kind: definition.kind ?? "delay",
          dueAt,
          runId: run.id,
          stepKey: step.key,
          payload: sanitizeSecrets(stepDefinition.input ?? {}) as Record<string, unknown>,
          tenantId: run.tenantId ?? null,
        }, runCtx)
        await this.kernel.adapter.steps.update(step.id, {status: "waiting", startedAt: this.kernel.iso()})
        run = (await this.kernel.adapter.runs.update(run.id, {
          status: "waiting",
          currentStep: step.key,
          currentStepIndex: currentIndex,
        }))!
        await this.kernel.recordTrace(run, "step.waiting", {stepKey: step.key, reason: "timer"}, runCtx)
        await this.kernel.recordTrace(run, "workflow.waiting", {stepKey: step.key, reason: "timer"}, runCtx)
        await this.kernel.publish(this.kernel.eventsModule.WorkflowRunWaiting, {
          eventId: crypto.randomUUID(),
          runId: run.id,
          stepKey: step.key,
          reason: "timer",
        }, runCtx)
        return run
      }

      if (type === "wait-signal") {
        const signalName = stepDefinition.signal?.name
        if (!signalName) {
          throw new WorkflowError(WORKFLOW_ERRORS.DEFINITION_INVALID, {issues: ["signal.name est requis."]})
        }
        const buffered = await this.kernel.adapter.signals.findOne({
          runId: run.id,
          name: signalName,
          status: "pending",
          tenantId: run.tenantId ?? null,
        })
        if (buffered) {
          const consumed = (await this.kernel.adapter.signals.update(buffered.id, {
            status: "consumed",
            consumedAt: this.kernel.iso(),
          }))!
          const output = consumed.payload
          await this.kernel.adapter.steps.update(step.id, {
            status: "completed",
            output,
            startedAt: step.startedAt ?? this.kernel.iso(),
            finishedAt: this.kernel.iso(),
          })
          const context: Record<string, unknown> = {
            ...run.context,
            results: {...((run.context.results as Record<string, unknown>) ?? {}), [step.key]: output},
          }
          run = (await this.kernel.adapter.runs.update(run.id, {context, currentStepIndex: currentIndex + 1}))!
          await this.kernel.recordTrace(run, "signal.consumed", {stepKey: step.key, name: signalName, signalId: consumed.id}, runCtx)
          await this.kernel.recordTrace(run, "step.completed", {stepKey: step.key, output}, runCtx)
          await this.kernel.publish(this.kernel.eventsModule.WorkflowStepCompleted, {
            eventId: crypto.randomUUID(),
            runId: run.id,
            stepKey: step.key,
            attempts: step.attempts,
          }, runCtx)
          continue
        }
        await this.kernel.adapter.steps.update(step.id, {status: "waiting", startedAt: this.kernel.iso()})
        run = (await this.kernel.adapter.runs.update(run.id, {
          status: "waiting",
          currentStep: step.key,
          currentStepIndex: currentIndex,
        }))!
        await this.kernel.recordTrace(run, "step.waiting", {stepKey: step.key, reason: "signal"}, runCtx)
        await this.kernel.recordTrace(run, "workflow.waiting", {stepKey: step.key, reason: "signal"}, runCtx)
        await this.kernel.publish(this.kernel.eventsModule.WorkflowRunWaiting, {
          eventId: crypto.randomUUID(),
          runId: run.id,
          stepKey: step.key,
          reason: "signal",
        }, runCtx)
        return run
      }

      const outcome = await this.executeActionStep(run, step, stepDefinition, version, runCtx)
      run = outcome.run
      if (!outcome.ok) {
        if (stepDefinition.optional) {
          await this.kernel.adapter.steps.update(step.id, {
            status: "skipped",
            error: outcome.error,
            finishedAt: this.kernel.iso(),
          })
          run = (await this.kernel.adapter.runs.update(run.id, {currentStepIndex: currentIndex + 1}))!
          await this.kernel.recordTrace(run, "step.skipped", {stepKey: step.key, error: outcome.error}, runCtx)
          continue
        }
        return this.failWithPolicy(run, version, outcome.error!, stepDefinition.key, runCtx)
      }
      run = (await this.kernel.adapter.runs.update(run.id, {currentStepIndex: currentIndex + 1}))!
    }
    const error: NormalizedError = {code: WORKFLOW_ERRORS.STEP_LIMIT.code, message: WORKFLOW_ERRORS.STEP_LIMIT.message}
    run = await this.kernel.adapter.runs.findById(run.id) as WorkflowRun
    return this.failWithPolicy(run, version, error, run.currentStep ?? "limit", runCtx)
  }

  private async checkWaiting(
    run: WorkflowRun,
    step: WorkflowStep,
    definition: WorkflowStepDefinition,
    ctx: WorkflowOperationContext,
  ): Promise<"waiting" | "completed" | "cancelled"> {
    const type = definition.type ?? "action"
    if (type === "human-task") {
      const task = await this.kernel.adapter.tasks.findOne({
        runId: run.id,
        stepKey: step.key,
        tenantId: run.tenantId ?? null,
      })
      if (!task) return "waiting"
      if (task.status === "completed") {
        const output = task.decision?.output !== undefined ? task.decision.output : {
          decision: task.decision?.decision,
          decidedBy: task.decidedBy,
          decidedAt: task.decidedAt,
        }
        await this.kernel.adapter.steps.update(step.id, {
          status: "completed",
          output,
          finishedAt: this.kernel.iso(),
        })
        const context = {
          ...run.context,
          results: {...((run.context.results as Record<string, unknown>) ?? {}), [step.key]: output},
        }
        await this.kernel.adapter.runs.update(run.id, {context})
        await this.kernel.recordTrace(run, "step.completed", {stepKey: step.key, output}, ctx)
        return "completed"
      }
      if (task.status === "cancelled") return "cancelled"
      return "waiting"
    }
    if (type === "timer") {
      const timerKey = definition.timer?.key ? `${run.id}:${definition.timer.key}` : `${run.id}:${step.key}:timer`
      const timer = await this.kernel.adapter.timers.findOne({key: timerKey})
      if (timer?.status === "fired") {
        const output = timer.payload ?? {fired: true, timerKey: timer.key}
        await this.kernel.adapter.steps.update(step.id, {
          status: "completed",
          output,
          finishedAt: this.kernel.iso(),
        })
        const context = {
          ...run.context,
          results: {...((run.context.results as Record<string, unknown>) ?? {}), [step.key]: output},
        }
        await this.kernel.adapter.runs.update(run.id, {context})
        await this.kernel.recordTrace(run, "step.completed", {stepKey: step.key, output}, ctx)
        return "completed"
      }
      if (timer?.status === "cancelled") return "cancelled"
      return "waiting"
    }
    if (type === "wait-signal") {
      const signalName = definition.signal?.name
      if (!signalName) return "waiting"
      const signal = await this.kernel.adapter.signals.findOne({
        runId: run.id,
        name: signalName,
        status: "pending",
        tenantId: run.tenantId ?? null,
      })
      if (!signal) return "waiting"
      const consumed = (await this.kernel.adapter.signals.update(signal.id, {
        status: "consumed",
        consumedAt: this.kernel.iso(),
      }))!
      const output = consumed.payload
      await this.kernel.adapter.steps.update(step.id, {
        status: "completed",
        output,
        finishedAt: this.kernel.iso(),
      })
      const context = {
        ...run.context,
        results: {...((run.context.results as Record<string, unknown>) ?? {}), [step.key]: output},
      }
      await this.kernel.adapter.runs.update(run.id, {context})
      await this.kernel.recordTrace(run, "signal.consumed", {stepKey: step.key, name: signalName, signalId: consumed.id}, ctx)
      await this.kernel.recordTrace(run, "step.completed", {stepKey: step.key, output}, ctx)
      return "completed"
    }
    return "waiting"
  }

  private async invokeIdempotent(
    key: string,
    operation: string,
    work: () => Promise<unknown> | unknown,
  ): Promise<unknown> {
    const existing = await this.kernel.adapter.idempotency.findOne({key})
    if (existing) return existing.result
    const result = await work()
    try {
      await this.kernel.adapter.idempotency.create({
        key,
        operation,
        status: "completed",
        result: sanitizeSecrets(result),
        tenantId: null,
      })
    } catch {
      // A concurrent replay may have stored the same key first: return its result.
      const raced = await this.kernel.adapter.idempotency.findOne({key})
      if (raced) return raced.result
    }
    return result
  }

  private async executeActionStep(
    initialRun: WorkflowRun,
    initialStep: WorkflowStep,
    definition: WorkflowStepDefinition,
    version: WorkflowVersion,
    ctx: WorkflowOperationContext,
  ): Promise<{ok: boolean; run: WorkflowRun; error?: NormalizedError}> {
    const action = definition.action ?? definition.key
    const maxAttempts = Math.max(1, definition.retry?.maxAttempts ?? version.policies.retry.maxAttempts)
    const backoffMs = definition.retry?.backoffMs ?? version.policies.retry.backoffMs
    let run = initialRun
    let step = initialStep
    const handler: StepHandler = this.kernel.requireHandler(action)
    const input = definition.input !== undefined ? definition.input : run.input
    const remainingAttempts = Math.max(1, maxAttempts - step.attempts)
    for (let attemptIndex = 0; attemptIndex < remainingAttempts; attemptIndex += 1) {
      const attempt = step.attempts + 1
      step = (await this.kernel.adapter.steps.update(step.id, {
        status: "running",
        attempts: attempt,
        startedAt: step.startedAt ?? this.kernel.iso(),
        error: null,
      }))!
      run = (await this.kernel.adapter.runs.update(run.id, {
        status: "running",
        currentStep: step.key,
        currentStepIndex: step.index,
      }))!
      await this.kernel.recordTrace(run, "step.started", {stepKey: step.key, action, attempt}, ctx)
      try {
        const output = await this.invokeIdempotent(step.idempotencyKey, action, () => handler({
          run,
          step,
          definition,
          input,
          context: {...run.context, results: {...((run.context.results as Record<string, unknown>) ?? {})}},
          idempotencyKey: step.idempotencyKey,
        }))
        const safeOutput = sanitizeSecrets(output)
        step = (await this.kernel.adapter.steps.update(step.id, {
          status: "completed",
          output: safeOutput,
          finishedAt: this.kernel.iso(),
          error: null,
        }))!
        const context = {
          ...run.context,
          results: {...((run.context.results as Record<string, unknown>) ?? {}), [step.key]: safeOutput},
        }
        run = (await this.kernel.adapter.runs.update(run.id, {context}))!
        await this.kernel.recordTrace(run, "step.completed", {stepKey: step.key, action, output: safeOutput}, ctx)
        await this.kernel.recordAudit("step", step.id, "execute", "allowed", ctx, {runId: run.id, stepKey: step.key})
        await this.kernel.publish(this.kernel.eventsModule.WorkflowStepCompleted, {
          eventId: crypto.randomUUID(),
          runId: run.id,
          stepKey: step.key,
          attempts: step.attempts,
        }, ctx)
        return {ok: true, run}
      } catch (error) {
        const normalized = normalizeError(error)
        step = (await this.kernel.adapter.steps.update(step.id, {error: normalized}))!
        if (attempt < maxAttempts && attemptIndex + 1 < remainingAttempts) {
          await sleep(backoffMs * attempt)
          continue
        }
        step = (await this.kernel.adapter.steps.update(step.id, {
          status: "failed",
          error: normalized,
          finishedAt: this.kernel.iso(),
        }))!
        await this.kernel.recordTrace(run, "step.failed", {stepKey: step.key, action, error: normalized, attempts: attempt}, ctx)
        await this.kernel.recordAudit("step", step.id, "execute", "failure", ctx, {runId: run.id, stepKey: step.key, error: normalized})
        await this.kernel.publish(this.kernel.eventsModule.WorkflowStepFailed, {
          eventId: crypto.randomUUID(),
          runId: run.id,
          stepKey: step.key,
          code: normalized.code,
          message: normalized.message,
        }, ctx)
        return {ok: false, run, error: normalized}
      }
    }
    const fallback: NormalizedError = {code: WORKFLOW_ERRORS.STEP_FAILED.code, message: WORKFLOW_ERRORS.STEP_FAILED.message}
    return {ok: false, run, error: fallback}
  }

  private async completeRun(run: WorkflowRun, ctx: WorkflowOperationContext): Promise<WorkflowRun> {
    const steps = (await this.kernel.adapter.steps.findMany({runId: run.id})).sort((left, right) => left.index - right.index)
    const last = [...steps].reverse().find(step => step.status === "completed")
    const output = last ? last.output : run.context.results
    const completed = (await this.kernel.adapter.runs.update(run.id, {
      status: "completed",
      output,
      finishedAt: this.kernel.iso(),
      currentStep: null,
    }))!
    await this.kernel.recordTrace(completed, "workflow.completed", {output}, ctx)
    await this.kernel.recordAudit("run", completed.id, "complete", "allowed", ctx, {workflowName: completed.workflowName})
    await this.kernel.publish(this.kernel.eventsModule.WorkflowRunCompleted, {
      eventId: crypto.randomUUID(),
      runId: completed.id,
      workflowName: completed.workflowName,
      status: completed.status,
    }, ctx)
    return completed
  }

  private async failWithPolicy(
    run: WorkflowRun,
    version: WorkflowVersion,
    error: NormalizedError,
    stepKey: string,
    ctx: WorkflowOperationContext,
  ): Promise<WorkflowRun> {
    const definition = version.steps.find(step => step.key === stepKey)
    const policy: ErrorPolicy = definition?.onFailure ?? version.policies.failure ?? this.kernel.config.policies.failure
    if (policy === "compensate" && this.kernel.config.capabilities.includes("compensation")) {
      return this.compensate(run, version, error, ctx)
    }
    if (policy === "block") {
      return this.blockRun(run, error, stepKey, ctx)
    }
    const failed = (await this.kernel.adapter.runs.update(run.id, {
      status: "failed",
      error,
      finishedAt: this.kernel.iso(),
      currentStep: stepKey,
    }))!
    await this.kernel.recordTrace(failed, "workflow.failed", {stepKey, error}, ctx)
    await this.kernel.recordAudit("run", failed.id, "fail", "allowed", ctx, {stepKey, error})
    await this.kernel.publish(this.kernel.eventsModule.WorkflowRunFailed, {
      eventId: crypto.randomUUID(),
      runId: failed.id,
      workflowName: failed.workflowName,
      code: error.code,
      message: error.message,
    }, ctx)
    return failed
  }

  private async blockRun(
    run: WorkflowRun,
    error: NormalizedError,
    stepKey: string | null,
    ctx: WorkflowOperationContext,
    reason = "compensation.failed",
  ): Promise<WorkflowRun> {
    const blocked = (await this.kernel.adapter.runs.update(run.id, {
      status: "blocked",
      error,
      finishedAt: null,
      currentStep: stepKey,
    }))!
    await this.kernel.recordTrace(blocked, "workflow.blocked", {stepKey: stepKey ?? undefined, reason, error}, ctx)
    await this.kernel.recordAudit("run", blocked.id, "blocked", "allowed", ctx, {reason, error})
    await this.kernel.publish(this.kernel.eventsModule.WorkflowRunBlocked, {
      eventId: crypto.randomUUID(),
      runId: blocked.id,
      stepKey: stepKey ?? undefined,
      reason,
    }, ctx)
    return blocked
  }

  private async compensate(
    run: WorkflowRun,
    version: WorkflowVersion,
    error: NormalizedError,
    ctx: WorkflowOperationContext,
  ): Promise<WorkflowRun> {
    const compensating = (await this.kernel.adapter.runs.update(run.id, {
      status: "compensating",
      error,
    }))!
    await this.kernel.recordTrace(compensating, "workflow.compensating", {error}, ctx)
    const steps = (await this.kernel.adapter.steps.findMany({runId: run.id, tenantId: run.tenantId ?? null}))
      .sort((left, right) => right.index - left.index)
    const completed = steps.filter(step => step.status === "completed")
    let order = 0
    for (const step of completed) {
      const definition = version.steps.find(candidate => candidate.key === step.key)
      const compensation = definition?.compensation
      if (!compensation) continue
      order += 1
      const idempotencyKey = compensation.idempotencyKey
        ? `${run.id}:${compensation.idempotencyKey}`
        : `${run.id}:${step.key}:compensation`
      let record = await this.kernel.adapter.compensations.findOne({runId: run.id, stepKey: step.key})
      if (!record) {
        record = await this.kernel.adapter.compensations.create({
          runId: run.id,
          stepId: step.id,
          stepKey: step.key,
          action: compensation.action,
          order,
          status: "pending",
          attempts: 0,
          idempotencyKey,
          input: compensation.input ?? step.output,
          output: undefined,
          error: null,
          executedAt: null,
          tenantId: run.tenantId ?? null,
        })
      }
      if (record.status === "completed") continue
      const result = await this.executeCompensation(record, step, version, ctx)
      if (!result.ok) {
        return this.blockRun(compensating, result.error!, step.key, ctx, "compensation.failed")
      }
    }
    const compensated = (await this.kernel.adapter.runs.update(run.id, {
      status: "compensated",
      error,
      finishedAt: this.kernel.iso(),
      currentStep: null,
    }))!
    await this.kernel.recordTrace(compensated, "workflow.compensated", {error}, ctx)
    await this.kernel.recordAudit("run", compensated.id, "compensate", "allowed", ctx, {error})
    await this.kernel.publish(this.kernel.eventsModule.WorkflowRunCompleted, {
      eventId: crypto.randomUUID(),
      runId: compensated.id,
      workflowName: compensated.workflowName,
      status: compensated.status,
    }, ctx)
    return compensated
  }

  private async executeCompensation(
    record: Compensation,
    step: WorkflowStep,
    version: WorkflowVersion,
    ctx: WorkflowOperationContext,
  ): Promise<{ok: boolean; compensation: Compensation; error?: NormalizedError}> {
    const maxAttempts = Math.max(1, version.policies.retry.maxAttempts)
    const handler = this.kernel.handlers.get(record.action)
    let current = record
    for (let attempt = current.attempts + 1; attempt <= maxAttempts; attempt += 1) {
      current = (await this.kernel.adapter.compensations.update(current.id, {
        status: "running",
        attempts: attempt,
        error: null,
      }))!
      await this.kernel.recordTrace({id: current.runId} as WorkflowRun, "compensation.started", {
        stepKey: current.stepKey,
        action: current.action,
        attempt,
      }, ctx)
      try {
        if (!handler) {
          throw new WorkflowError(WORKFLOW_ERRORS.HANDLER_MISSING, {action: current.action, kind: "compensation"})
        }
        const output = await this.invokeIdempotent(current.idempotencyKey, `compensation:${current.action}`, () => handler({
          run: {id: current.runId} as WorkflowRun,
          step,
          definition: {key: step.key, compensation: {action: current.action}},
          input: current.input,
          context: {stepOutput: step.output},
          idempotencyKey: current.idempotencyKey,
        }))
        current = (await this.kernel.adapter.compensations.update(current.id, {
          status: "completed",
          output: sanitizeSecrets(output),
          executedAt: this.kernel.iso(),
          error: null,
        }))!
        await this.kernel.recordTrace({id: current.runId} as WorkflowRun, "compensation.completed", {
          stepKey: current.stepKey,
          action: current.action,
          order: current.order,
        }, ctx)
        await this.kernel.recordAudit("compensation", current.id, "execute", "allowed", ctx, {
          runId: current.runId,
          stepKey: current.stepKey,
          action: current.action,
        })
        await this.kernel.publish(this.kernel.eventsModule.WorkflowCompensationCompleted, {
          eventId: crypto.randomUUID(),
          runId: current.runId,
          stepKey: current.stepKey,
          action: current.action,
        }, ctx)
        return {ok: true, compensation: current}
      } catch (error) {
        const normalized = normalizeError(error)
        current = (await this.kernel.adapter.compensations.update(current.id, {error: normalized}))!
        if (attempt < maxAttempts) continue
        current = (await this.kernel.adapter.compensations.update(current.id, {
          status: "failed",
          error: normalized,
        }))!
        await this.kernel.recordTrace({id: current.runId} as WorkflowRun, "compensation.failed", {
          stepKey: current.stepKey,
          action: current.action,
          error: normalized,
        }, ctx)
        await this.kernel.recordAudit("compensation", current.id, "execute", "failure", ctx, {
          runId: current.runId,
          stepKey: current.stepKey,
          action: current.action,
          error: normalized,
        })
        await this.kernel.publish(this.kernel.eventsModule.WorkflowCompensationFailed, {
          eventId: crypto.randomUUID(),
          runId: current.runId,
          stepKey: current.stepKey,
          action: current.action,
          code: normalized.code,
          message: normalized.message,
        }, ctx)
        return {
          ok: false,
          compensation: current,
          error: {
            code: WORKFLOW_ERRORS.COMPENSATION_FAILED.code,
            message: `Compensation "${current.action}" échouée pour l'étape "${current.stepKey}".`,
            details: {stepKey: current.stepKey, action: current.action, cause: normalized},
          },
        }
      }
    }
    return {
      ok: false,
      compensation: current,
      error: {code: WORKFLOW_ERRORS.COMPENSATION_FAILED.code, message: WORKFLOW_ERRORS.COMPENSATION_FAILED.message},
    }
  }

  /** Resume a waiting, pending or blocked run. Blocked runs retry failed compensations. */
  async resume(runId: string, ctx: WorkflowOperationContext = {}): Promise<WorkflowRun> {
    this.assertEnabled()
    const run = await this.getRun(runId, ctx)
    if (TERMINAL.includes(run.status)) {
      throw new WorkflowError(WORKFLOW_ERRORS.RUN_NOT_ACTIVE, {runId, status: run.status})
    }
    const runCtx: WorkflowOperationContext = {
      actorId: ctx.actorId ?? run.actorId ?? null,
      tenantId: run.tenantId ?? null,
      correlationId: ctx.correlationId ?? run.correlationId ?? null,
    }
    if (run.status === "blocked") {
      const version = await this.versionFor(run)
      const failed = await this.kernel.adapter.compensations.findMany({runId: run.id, status: "failed"})
      const runSteps = await this.kernel.adapter.steps.findMany({runId: run.id})
      let pending = (await this.kernel.adapter.runs.update(run.id, {status: "compensating"}))!
      for (const compensation of failed.sort((left, right) => left.order - right.order)) {
        const step = runSteps.find(candidate => candidate.key === compensation.stepKey)!
        const retried = (await this.kernel.adapter.compensations.update(compensation.id, {attempts: 0}))!
        const result = await this.executeCompensation(retried, step, version, runCtx)
        if (!result.ok) return this.blockRun(pending, result.error!, compensation.stepKey, runCtx, "compensation.failed")
      }
      pending = (await this.kernel.adapter.runs.update(run.id, {
        status: "compensated",
        finishedAt: this.kernel.iso(),
        currentStep: null,
      }))!
      await this.kernel.recordTrace(pending, "workflow.compensated", {error: pending.error}, runCtx)
      return pending
    }
    await this.kernel.recordTrace(run, "workflow.resumed", {}, runCtx)
    return this.executeRun(run.id, runCtx)
  }

  /**
   * Crash recovery: processes due timers and resumes every non-terminal run.
   * Safe to call on restart; idempotency keys prevent double effects.
   */
  async recover(): Promise<{runs: WorkflowRun[]; timers: number}> {
    this.assertEnabled()
    let timers = 0
    if (this.kernel.config.capabilities.includes("timers")) {
      const fired = await this.kernel.timers.processDue()
      timers = fired.length
    }
    const runs = await this.kernel.adapter.runs.findMany()
    const resumed: WorkflowRun[] = []
    for (const run of runs.filter(candidate => ["pending", "running", "waiting", "compensating"].includes(candidate.status))) {
      try {
        resumed.push(await this.resume(run.id, {tenantId: run.tenantId ?? null, actorId: run.actorId ?? null}))
      } catch {
        resumed.push((await this.kernel.adapter.runs.findById(run.id))!)
      }
    }
    return {runs: resumed, timers}
  }

  async signal(
    runId: string,
    name: string,
    payload: unknown,
    ctx: WorkflowOperationContext = {},
  ): Promise<SignalRecord> {
    this.assertEnabled()
    const run = await this.getRun(runId, ctx)
    if (!name) throw new WorkflowError(WORKFLOW_ERRORS.VALIDATION_FAILED, {issues: ["signal.name est requis."]})
    const runCtx: WorkflowOperationContext = {
      actorId: ctx.actorId ?? run.actorId ?? null,
      tenantId: run.tenantId ?? null,
      correlationId: ctx.correlationId ?? run.correlationId ?? null,
    }
    if (TERMINAL.includes(run.status)) {
      throw new WorkflowError(WORKFLOW_ERRORS.RUN_NOT_ACTIVE, {runId, status: run.status})
    }
    const version = await this.versionFor(run)
    const current = version.steps[run.currentStepIndex]
    const expects = current?.type === "wait-signal" && current.signal?.name === name && run.status === "waiting"
    const policy = version.policies.signalPolicy ?? this.kernel.config.policies.signalPolicy
    if (!expects && policy === "reject") {
      const rejected = await this.kernel.adapter.signals.create({
        runId: run.id,
        name,
        payload: sanitizeSecrets(payload),
        correlationId: ctx.correlationId ?? run.correlationId ?? null,
        status: "rejected",
        receivedAt: this.kernel.iso(),
        consumedAt: null,
        receivedBy: ctx.actorId ?? null,
        tenantId: run.tenantId ?? null,
      })
      await this.kernel.recordTrace(run, "signal.rejected", {name, signalId: rejected.id}, runCtx)
      await this.kernel.recordAudit("signal", rejected.id, "receive", "denied", runCtx, {runId, name})
      throw new WorkflowError(WORKFLOW_ERRORS.SIGNAL_REJECTED, {runId, name})
    }
    const status = expects ? "consumed" : "pending"
    const signal = await this.kernel.adapter.signals.create({
      runId: run.id,
      name,
      payload: sanitizeSecrets(payload),
      correlationId: ctx.correlationId ?? run.correlationId ?? null,
      status,
      receivedAt: this.kernel.iso(),
      consumedAt: expects ? this.kernel.iso() : null,
      receivedBy: ctx.actorId ?? null,
      tenantId: run.tenantId ?? null,
    })
    await this.kernel.recordTrace(run, "signal.received", {name, signalId: signal.id, buffered: !expects}, runCtx)
    await this.kernel.recordAudit("signal", signal.id, "receive", "allowed", runCtx, {runId, name, buffered: !expects})
    await this.kernel.publish(this.kernel.eventsModule.WorkflowSignalReceived, {
      eventId: crypto.randomUUID(),
      runId: run.id,
      name,
      signalId: signal.id,
    }, runCtx)
    if (expects) {
      const step = await this.kernel.adapter.steps.findOne({runId: run.id, key: current.key})
      if (step) {
        await this.kernel.adapter.steps.update(step.id, {
          status: "completed",
          output: signal.payload,
          finishedAt: this.kernel.iso(),
        })
        const context = {
          ...run.context,
          results: {...((run.context.results as Record<string, unknown>) ?? {}), [step.key]: signal.payload},
        }
        const updated = (await this.kernel.adapter.runs.update(run.id, {
          context,
          status: "running",
          currentStepIndex: run.currentStepIndex + 1,
        }))!
        await this.kernel.recordTrace(updated, "signal.consumed", {stepKey: step.key, name, signalId: signal.id}, runCtx)
        await this.kernel.recordTrace(updated, "step.completed", {stepKey: step.key, output: signal.payload}, runCtx)
        await this.kernel.publish(this.kernel.eventsModule.WorkflowStepCompleted, {
          eventId: crypto.randomUUID(),
          runId: run.id,
          stepKey: step.key,
          attempts: step.attempts,
        }, runCtx)
        await this.executeRun(run.id, runCtx)
      }
    }
    return (await this.kernel.adapter.signals.findById(signal.id))!
  }

  async cancel(runId: string, reason: string, ctx: WorkflowOperationContext = {}): Promise<WorkflowRun> {
    this.assertEnabled()
    const run = await this.getRun(runId, ctx)
    if (TERMINAL.includes(run.status)) return run
    const runCtx: WorkflowOperationContext = {
      actorId: ctx.actorId ?? run.actorId ?? null,
      tenantId: run.tenantId ?? null,
      correlationId: ctx.correlationId ?? run.correlationId ?? null,
    }
    const cancelled = (await this.kernel.adapter.runs.update(run.id, {
      status: "cancelled",
      finishedAt: this.kernel.iso(),
      error: {code: WORKFLOW_ERRORS.RUN_NOT_ACTIVE.code, message: reason || "Exécution annulée."},
    }))!
    const timers = await this.kernel.adapter.timers.findMany({runId: run.id, status: "pending"})
    for (const timer of timers) {
      await this.kernel.adapter.timers.update(timer.id, {status: "cancelled", cancelledAt: this.kernel.iso()})
      await this.kernel.recordTrace(cancelled, "timer.cancelled", {key: timer.key}, runCtx)
    }
    const tasks = await this.kernel.adapter.tasks.findMany({runId: run.id})
    for (const task of tasks.filter(candidate => candidate.status === "pending" || candidate.status === "assigned")) {
      await this.kernel.adapter.tasks.update(task.id, {status: "cancelled"})
    }
    await this.kernel.recordTrace(cancelled, "workflow.cancelled", {reason}, runCtx)
    await this.kernel.recordAudit("run", run.id, "cancel", "allowed", runCtx, {reason})
    await this.kernel.publish(this.kernel.eventsModule.WorkflowRunCompleted, {
      eventId: crypto.randomUUID(),
      runId: run.id,
      workflowName: run.workflowName,
      status: cancelled.status,
    }, runCtx)
    return cancelled
  }
}
