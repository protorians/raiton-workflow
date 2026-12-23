import "reflect-metadata"
import {Arg, GqlContext, GqlCurrentUser, Mutation, Query, Resolver} from "raiton/graphql"
import {Authenticate} from "raiton/auth"
import {t} from "raiton/contracts"
import type {AuthPrincipal} from "raiton/types"
import {Hookable} from "raiton/framework"
import {WorkflowRuntime} from "../kernel.ts"
import {requestContext} from "../controllers/workflow.controller.ts"

function workflow() {
  return WorkflowRuntime.require()
}

function principalId(principal: AuthPrincipal | null): string {
  if (!principal) {
    throw Object.assign(new Error("UNAUTHENTICATED"), {code: "WORKFLOW_PERMISSION_DENIED", status: 401})
  }
  return principal.id
}

/**
 * Optional GraphQL surface. Every field delegates to the same service and
 * guards as REST, without duplicating business rules.
 */
@Hookable()
@Resolver("WorkflowQuery")
@Authenticate("jwt")
export class WorkflowGraphQLResolver {
  @Query("workflowRun", {result: t.any()})
  run(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("runId", t.string()) runId: string,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return workflow().sagas.inspect(runId, requestContext(context, principal))
  }

  @Query("workflowRuns", {result: t.array(t.any())})
  runs(@GqlCurrentUser() principal: AuthPrincipal | null, @GqlContext() context: any) {
    principalId(principal)
    return workflow().sagas.listRuns({}, requestContext(context, principal))
  }

  @Query("workflowTasks", {result: t.array(t.any())})
  tasks(@GqlCurrentUser() principal: AuthPrincipal | null, @GqlContext() context: any) {
    principalId(principal)
    return workflow().tasks.list({}, requestContext(context, principal))
  }

  @Query("workflowTraces", {result: t.array(t.any())})
  traces(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("runId", t.string()) runId: string,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return workflow().traces.list(runId, requestContext(context, principal))
  }

  @Mutation("startWorkflow", {result: t.any()})
  start(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("workflowName", t.string()) workflowName: string,
    @Arg("input", t.optional(t.any())) input: unknown,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return workflow().sagas.start(workflowName, input, requestContext(context, principal))
  }

  @Mutation("signalWorkflow", {result: t.any()})
  signal(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("runId", t.string()) runId: string,
    @Arg("name", t.string()) name: string,
    @Arg("payload", t.optional(t.any())) payload: unknown,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return workflow().sagas.signal(runId, name, payload, requestContext(context, principal))
  }

  @Mutation("decideWorkflowTask", {result: t.any()})
  decide(
    @GqlCurrentUser() principal: AuthPrincipal | null,
    @Arg("taskId", t.string()) taskId: string,
    @Arg("decision", t.string()) decision: string,
    @Arg("output", t.optional(t.any())) output: unknown,
    @GqlContext() context: any,
  ) {
    principalId(principal)
    return workflow().tasks.decide(taskId, {decision, output}, requestContext(context, principal))
  }
}
