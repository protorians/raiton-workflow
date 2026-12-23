import {CommandHandler, QueryHandler} from "raiton/cqrs"
import {Hookable} from "raiton/framework"
import {WorkflowRuntime, type WorkflowKernel} from "../kernel.ts"
import type {WorkflowOperationContext} from "../types.ts"
import * as C from "./contracts.ts"

function kernel(): WorkflowKernel {
  return WorkflowRuntime.require()
}

function ctxOf(payload: Record<string, any>): WorkflowOperationContext {
  return {
    actorId: payload.actorId ?? null,
    tenantId: payload.tenantId ?? null,
    correlationId: payload.correlationId ?? payload.requestId ?? null,
    requestId: payload.requestId ?? null,
  }
}

@Hookable()
@CommandHandler(C.PublishDefinitionCommand)
export class PublishDefinitionHandler {
  async handle(message: any) {
    return kernel().versioning.publish(message.payload, ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.StartWorkflowCommand)
export class StartWorkflowHandler {
  async handle(message: any) {
    return kernel().sagas.start(message.payload.workflowName, message.payload.input, ctxOf(message.payload), {
      version: message.payload.version,
      idempotencyKey: message.payload.idempotencyKey,
      correlationId: message.payload.correlationId,
    })
  }
}

@Hookable()
@CommandHandler(C.SignalWorkflowCommand)
export class SignalWorkflowHandler {
  async handle(message: any) {
    return kernel().sagas.signal(message.payload.runId, message.payload.name, message.payload.payload, ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.ResumeWorkflowCommand)
export class ResumeWorkflowHandler {
  async handle(message: any) {
    return kernel().sagas.resume(message.payload.runId, ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.CancelWorkflowCommand)
export class CancelWorkflowHandler {
  async handle(message: any) {
    return kernel().sagas.cancel(message.payload.runId, message.payload.reason, ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.MigrateWorkflowCommand)
export class MigrateWorkflowHandler {
  async handle(message: any) {
    return kernel().versioning.migrate(message.payload.runId, message.payload.targetVersion, ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.DecideTaskCommand)
export class DecideTaskHandler {
  async handle(message: any) {
    return kernel().tasks.decide(message.payload.taskId, {
      decision: message.payload.decision,
      output: message.payload.output,
      comment: message.payload.comment,
    }, ctxOf(message.payload))
  }
}

@Hookable()
@CommandHandler(C.AssignTaskCommand)
export class AssignTaskHandler {
  async handle(message: any) {
    return kernel().tasks.assign(message.payload.taskId, message.payload.assignee, ctxOf(message.payload))
  }
}

@Hookable()
@QueryHandler(C.GetWorkflowRunQuery)
export class GetWorkflowRunHandler {
  async handle(message: any) {
    return kernel().sagas.getRun(message.payload.runId, ctxOf(message.payload))
  }
}

@Hookable()
@QueryHandler(C.InspectWorkflowRunQuery)
export class InspectWorkflowRunHandler {
  async handle(message: any) {
    return kernel().sagas.inspect(message.payload.runId, ctxOf(message.payload))
  }
}

@Hookable()
@QueryHandler(C.ListWorkflowRunsQuery)
export class ListWorkflowRunsHandler {
  async handle(message: any) {
    const runs = await kernel().sagas.listRuns({
      ...(message.payload.workflowName ? {workflowName: message.payload.workflowName} : {}),
      ...(message.payload.status ? {status: message.payload.status} : {}),
    }, ctxOf(message.payload))
    const offset = Math.max(0, message.payload.offset ?? 0)
    const limit = Math.min(200, Math.max(1, message.payload.limit ?? 50))
    return {items: runs.slice(offset, offset + limit), total: runs.length, limit, offset}
  }
}

@Hookable()
@QueryHandler(C.ReplayWorkflowRunQuery)
export class ReplayWorkflowRunHandler {
  async handle(message: any) {
    return kernel().traces.replay(message.payload.runId, ctxOf(message.payload))
  }
}

@Hookable()
@QueryHandler(C.ListWorkflowTasksQuery)
export class ListWorkflowTasksHandler {
  async handle(message: any) {
    const p = message.payload
    return kernel().tasks.list({
      ...(p.runId ? {runId: p.runId} : {}),
      ...(p.status ? {status: p.status} : {}),
      ...(p.assignee ? {assignee: p.assignee} : {}),
      ...(p.role ? {role: p.role} : {}),
      ...(p.queue ? {queue: p.queue} : {}),
    } as any, ctxOf(p))
  }
}

@Hookable()
@QueryHandler(C.ListWorkflowTimersQuery)
export class ListWorkflowTimersHandler {
  async handle(message: any) {
    const p = message.payload
    return kernel().timers.list({
      ...(p.runId ? {runId: p.runId} : {}),
      ...(p.status ? {status: p.status} : {}),
    } as any, ctxOf(p))
  }
}

@Hookable()
@QueryHandler(C.ListWorkflowDefinitionsQuery)
export class ListWorkflowDefinitionsHandler {
  async handle(message: any) {
    return kernel().versioning.listDefinitions(ctxOf(message.payload))
  }
}
