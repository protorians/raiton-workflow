import {Authenticate, CurrentUser, Public, Scopes} from "raiton/auth"
import {Body, Controllable, Get, HealthCheck, Hookable, Param, Post, Req} from "raiton/framework"
import {Input, Output} from "raiton/contracts"
import type {AuthPrincipal} from "raiton/types"
import {WorkflowRuntime} from "../kernel.ts"
import {workflowHealth} from "../plugin.ts"
import {isWorkflowError, WORKFLOW_ERRORS, WorkflowError} from "../errors.ts"
import type {WorkflowOperationContext} from "../types.ts"
import {
  AssignTaskBody,
  CancelBody,
  DecisionBody,
  ListQuery,
  MigrateBody,
  PublishDefinitionBody,
  SignalBody,
  StartWorkflowBody,
  View,
} from "../http/contracts.ts"

function workflow() {
  return WorkflowRuntime.require()
}

export async function run<T>(work: () => Promise<T> | T): Promise<T | Record<string, unknown>> {
  try {
    return await work()
  } catch (error) {
    if (isWorkflowError(error)) {
      return {
        error: true,
        code: error.code,
        status: error.status,
        statusCode: error.status,
        message: error.message,
        ...(error.details ? {details: error.details} : {}),
        docsUrl: error.docsUrl,
      }
    }
    throw error
  }
}

function header(req: any, name: string): string | undefined {
  const headers = req?.headers
  if (!headers) return undefined
  if (typeof headers.get === "function") return headers.get(name) ?? undefined
  return headers[name] ?? headers[name.toLowerCase()] ?? undefined
}

export function requestContext(req: any, principal: AuthPrincipal | null = null): WorkflowOperationContext {
  const tenantHeader = header(req, "x-tenant-id") ?? header(req, "x-organization-id")
  const principalTenant = (principal?.attributes as any)?.tenantId ?? (principal?.attributes as any)?.organizationId ?? null
  return {
    actorId: principal?.id ?? null,
    tenantId: tenantHeader ?? principalTenant ?? null,
    correlationId: req?.state?.requestId ?? header(req, "x-correlation-id") ?? null,
    requestId: req?.state?.requestId ?? null,
    ip: req?.ip ?? header(req, "x-forwarded-for") ?? null,
  }
}

export function unauthorized(): never {
  throw Object.assign(
    new WorkflowError(WORKFLOW_ERRORS.PERMISSION_DENIED, {reason: "unauthenticated"}),
    {status: 401},
  )
}

function principalOrFail(principal: AuthPrincipal | null): AuthPrincipal {
  if (!principal) unauthorized()
  return principal!
}

@Hookable()
@Controllable("/workflows")
export class WorkflowController {
  @Get("/health")
  @Public()
  @HealthCheck({summary: "Santé de @raiton/workflow"})
  @Output(View)
  health() {
    return run(() => workflowHealth())
  }

  @Post("/definitions")
  @Authenticate("jwt")
  @Scopes("workflow:write")
  @Input(PublishDefinitionBody)
  @Output(View)
  publish(@CurrentUser() principal: AuthPrincipal | null, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().versioning.publish(body, requestContext(req, principal)))
  }

  @Get("/definitions")
  @Authenticate("jwt")
  @Scopes("workflow:read")
  @Output(View)
  definitions(@CurrentUser() principal: AuthPrincipal | null, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().versioning.listDefinitions(requestContext(req, principal)))
  }

  @Get("/definitions/:name/versions")
  @Authenticate("jwt")
  @Scopes("workflow:read")
  @Output(View)
  versions(@CurrentUser() principal: AuthPrincipal | null, @Param("name") name: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().versioning.listVersions(name, requestContext(req, principal)))
  }

  @Post("/runs")
  @Authenticate("jwt")
  @Scopes("workflow:start")
  @Input(StartWorkflowBody)
  @Output(View)
  start(@CurrentUser() principal: AuthPrincipal | null, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().sagas.start(body.workflowName, body.input, requestContext(req, principal), {
      version: body.version,
      idempotencyKey: body.idempotencyKey,
      correlationId: body.correlationId,
    }))
  }

  @Get("/runs")
  @Authenticate("jwt")
  @Scopes("workflow:read")
  @Input({query: ListQuery})
  @Output(View)
  listRuns(@CurrentUser() principal: AuthPrincipal | null, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().sagas.listRuns({
      ...(req?.query?.workflowName ? {workflowName: req.query.workflowName} : {}),
      ...(req?.query?.status ? {status: req.query.status} : {}),
    }, requestContext(req, principal)))
  }

  @Get("/runs/:id")
  @Authenticate("jwt")
  @Scopes("workflow:read")
  @Output(View)
  inspect(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().sagas.inspect(id, requestContext(req, principal)))
  }

  @Get("/runs/:id/traces")
  @Authenticate("jwt")
  @Scopes("workflow:read")
  @Output(View)
  traces(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().traces.list(id, requestContext(req, principal)))
  }

  @Post("/runs/:id/signal")
  @Authenticate("jwt")
  @Scopes("workflow:signal")
  @Input(SignalBody)
  @Output(View)
  signal(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().sagas.signal(id, body.name, body.payload, requestContext(req, principal)))
  }

  @Post("/runs/:id/resume")
  @Authenticate("jwt")
  @Scopes("workflow:start")
  @Output(View)
  resume(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().sagas.resume(id, requestContext(req, principal)))
  }

  @Post("/runs/:id/cancel")
  @Authenticate("jwt")
  @Scopes("workflow:start")
  @Input(CancelBody)
  @Output(View)
  cancel(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().sagas.cancel(id, body.reason, requestContext(req, principal)))
  }

  @Post("/runs/:id/migrate")
  @Authenticate("jwt")
  @Scopes("workflow:write")
  @Input(MigrateBody)
  @Output(View)
  migrate(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().versioning.migrate(id, body.targetVersion, requestContext(req, principal)))
  }

  @Get("/runs/:id/compensations")
  @Authenticate("jwt")
  @Scopes("workflow:read")
  @Output(View)
  async compensations(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Req() req: any) {
    principalOrFail(principal)
    const inspection = await workflow().sagas.inspect(id, requestContext(req, principal))
    return inspection.compensations
  }

  @Get("/timers")
  @Authenticate("jwt")
  @Scopes("workflow:read")
  @Output(View)
  timers(@CurrentUser() principal: AuthPrincipal | null, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().timers.list({
      ...(req?.query?.runId ? {runId: req.query.runId} : {}),
      ...(req?.query?.status ? {status: req.query.status} : {}),
    } as any, requestContext(req, principal)))
  }

  @Post("/timers/process")
  @Authenticate("jwt")
  @Scopes("workflow:write")
  @Output(View)
  processTimers(@CurrentUser() principal: AuthPrincipal | null, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().timers.processDue())
  }

  @Get("/tasks")
  @Authenticate("jwt")
  @Scopes("workflow:tasks")
  @Output(View)
  tasks(@CurrentUser() principal: AuthPrincipal | null, @Req() req: any) {
    principalOrFail(principal)
    const q = req?.query ?? {}
    return run(() => workflow().tasks.list({
      ...(q.runId ? {runId: q.runId} : {}),
      ...(q.status ? {status: q.status} : {}),
      ...(q.assignee ? {assignee: q.assignee} : {}),
      ...(q.role ? {role: q.role} : {}),
      ...(q.queue ? {queue: q.queue} : {}),
    } as any, requestContext(req, principal)))
  }

  @Post("/tasks/:id/decide")
  @Authenticate("jwt")
  @Scopes("workflow:tasks")
  @Input(DecisionBody)
  @Output(View)
  decide(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().tasks.decide(id, {
      decision: body.decision,
      output: body.output,
      comment: body.comment,
    }, requestContext(req, principal)))
  }

  @Post("/tasks/:id/assign")
  @Authenticate("jwt")
  @Scopes("workflow:tasks")
  @Input(AssignTaskBody)
  @Output(View)
  assign(@CurrentUser() principal: AuthPrincipal | null, @Param("id") id: string, @Body() body: any, @Req() req: any) {
    principalOrFail(principal)
    return run(() => workflow().tasks.assign(id, body.assignee, requestContext(req, principal)))
  }
}
