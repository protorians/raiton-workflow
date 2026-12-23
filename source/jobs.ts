import "reflect-metadata"
import {Every, Hookable, Scheduler} from "raiton/framework"
import {Process, Processor, QUEUE_PROCESSOR_METADATA} from "raiton/queues"
import type {ProcessorMetadataInterface} from "raiton/types"
import {WorkflowRuntime} from "./kernel.ts"

function ProcessCompat(name: string) {
  return (target: any, propertyKey: string): void => {
    const construct = target.constructor
    let metadata = Reflect.getMetadata(QUEUE_PROCESSOR_METADATA, construct) as ProcessorMetadataInterface | undefined
    if (!metadata) {
      metadata = {name: construct.name, queue: "default", processes: [], events: []}
      Reflect.defineMetadata(QUEUE_PROCESSOR_METADATA, metadata, construct)
      Reflect.defineMetadata(QUEUE_PROCESSOR_METADATA, metadata, target)
    }
    metadata.processes.push({name, propertyKey, options: {}})
  }
}

@Hookable()
@Scheduler({name: "raiton-workflow-maintenance"})
export class WorkflowMaintenanceScheduler {
  @Every("15s", {name: "workflow:timers"})
  async processTimers(): Promise<void> {
    const kernel = WorkflowRuntime.current
    if (!kernel || !kernel.config.capabilities.includes("timers")) return
    await kernel.timers.processDue()
  }

  @Every("1m", {name: "workflow:recovery"})
  async recover(): Promise<void> {
    const kernel = WorkflowRuntime.current
    if (!kernel || !kernel.config.capabilities.includes("sagas")) return
    await kernel.sagas.recover()
  }
}

@Hookable()
@Processor("workflow-timers", {concurrency: 5, timeoutMs: 30_000})
export class WorkflowTimerProcessor {
  @ProcessCompat("timer")
  async timer(job: any): Promise<void> {
    const kernel = WorkflowRuntime.current
    if (!kernel || !kernel.config.capabilities.includes("timers")) return
    await kernel.timers.processDue(job?.data?.at)
  }
}

@Hookable()
@Processor("workflow-human-tasks", {concurrency: 5, timeoutMs: 30_000})
export class WorkflowTaskProcessor {
  @ProcessCompat("task-decision")
  async decide(job: any): Promise<void> {
    const kernel = WorkflowRuntime.current
    if (!kernel || !kernel.config.capabilities.includes("human-tasks")) return
    await kernel.tasks.decide(job.data.taskId, {
      decision: job.data.decision,
      output: job.data.output,
      comment: job.data.comment,
    }, {
      actorId: job.data.actorId ?? "queue",
      tenantId: job.data.tenantId ?? null,
      correlationId: job.data.correlationId ?? null,
    })
  }

  @ProcessCompat("task-expire")
  async expire(job: any): Promise<void> {
    const kernel = WorkflowRuntime.current
    if (!kernel || !kernel.config.capabilities.includes("human-tasks")) return
    await kernel.tasks.expireTask(job.data.taskId, {
      tenantId: job.data.tenantId ?? null,
      actorId: job.data.actorId ?? "system",
    })
  }
}

// Keep the framework decorator type referenced for generated bundles.
export const WORKFLOW_QUEUE_NAMES = ["workflow-timers", "workflow-human-tasks"] as const
export type WorkflowProcessDecorator = ReturnType<typeof Process>
