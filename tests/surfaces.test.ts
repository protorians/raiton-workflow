import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {validateContract} from "raiton/contracts"
import {
  DecideTaskCommand,
  GetWorkflowRunQuery,
  PublishDefinitionCommand,
  StartWorkflowCommand,
} from "../source/cqrs/contracts.ts"
import {
  DecisionBody,
  PublishDefinitionBody,
  SignalBody,
  StartWorkflowBody,
} from "../source/http/contracts.ts"
import {WorkflowController} from "../source/controllers/workflow.controller.ts"
import {WorkflowMcpServer, WORKFLOW_MCP_TOOLS} from "../source/mcp/server.ts"
import {WorkflowGraphQLResolver} from "../source/graphql/resolvers.ts"
import {PublishDefinitionHandler, StartWorkflowHandler} from "../source/cqrs/handlers.ts"
import {setupKernel, context} from "./helpers.ts"

describe("schema-first contracts", () => {
  it("validates CQRS command and query payloads", () => {
    const valid = StartWorkflowCommand.validate({workflowName: "order", input: {id: 1}})
    expect(valid.success).toBe(true)
    const invalid = StartWorkflowCommand.validate({input: {id: 1}})
    expect(invalid.success).toBe(false)
    expect(DecideTaskCommand.validate({taskId: "t1", decision: "approved"}).success).toBe(true)
    expect(GetWorkflowRunQuery.validate({runId: "r1"}).success).toBe(true)
    expect(PublishDefinitionCommand.validate({name: "order", steps: [{key: "a"}]}).success).toBe(true)
  })

  it("validates REST bodies from the same schema-first contracts", async () => {
    expect((await validateContract(StartWorkflowBody, {workflowName: "order", input: {}})).success).toBe(true)
    expect((await validateContract(StartWorkflowBody, {input: {}})).success).toBe(false)
    expect((await validateContract(PublishDefinitionBody, {name: "order", steps: []})).success).toBe(true)
    expect((await validateContract(SignalBody, {name: "go"})).success).toBe(true)
    expect((await validateContract(DecisionBody, {decision: "approved"})).success).toBe(true)
  })

  it("registers a single handler per CQRS action", () => {
    const handler = new StartWorkflowHandler()
    expect(typeof handler.handle).toBe("function")
    expect(typeof new PublishDefinitionHandler().handle).toBe("function")
  })
})

describe("REST, GraphQL and MCP surfaces", () => {
  it("exposes health and guarded routes on the controller", async () => {
    const {kernel} = setupKernel()
    const controller = new WorkflowController()
    const health = await controller.health() as any
    expect(health.status).toBe("healthy")
    expect(kernel).toBeTruthy()
    for (const method of ["publish", "definitions", "versions", "start", "listRuns", "inspect", "traces", "signal", "resume", "cancel", "migrate", "compensations", "timers", "processTimers", "tasks", "decide", "assign"]) {
      expect(typeof (WorkflowController.prototype as any)[method]).toBe("function")
    }
  })

  it("exposes GraphQL fields delegating to the same services", async () => {
    const {kernel} = setupKernel()
    await kernel.versioning.publish({name: "gql-flow", steps: [{key: "a", action: "a"}]})
    kernel.registerHandler("a", () => ({ok: true}))
    const resolver = new WorkflowGraphQLResolver()
    const run = await resolver.start({id: "user-1"} as any, "gql-flow", {}, {req: {headers: {}}})
    expect(run.status).toBe("completed")
    const result = await resolver.run({id: "user-1"} as any, run.id, {req: {headers: {}}})
    expect(result.run.id).toBe(run.id)
  })

  it("declares MCP tools with scopes and delegates to the kernel", async () => {
    expect(WORKFLOW_MCP_TOOLS.map(tool => tool.name)).toEqual([
      "workflow.start", "workflow.signal", "workflow.status", "workflow.tasks",
    ])
    const {kernel} = setupKernel()
    await kernel.versioning.publish({
      name: "mcp-flow",
      steps: [{key: "wait", type: "wait-signal", signal: {name: "go"}}],
    })
    const server = new WorkflowMcpServer()
    const run = await server.start("mcp-flow", {}, undefined, undefined, "agent-1", undefined, "corr-mcp")
    expect(run.status).toBe("waiting")
    const status = await server.status(run.id, "agent-1", undefined, "corr-mcp")
    expect(status.run.id).toBe(run.id)
    await server.signal(run.id, "go", {ok: true}, "agent-1", undefined, "corr-mcp")
    const completed = await server.status(run.id, "agent-1", undefined, "corr-mcp")
    expect(completed.run.status).toBe("completed")
    expect(Array.isArray(await server.tasks(undefined, undefined, undefined, undefined, "agent-1"))).toBe(true)
  })

  it("generates Studio resources from the same contracts", async () => {
    const {WORKFLOW_STUDIO_RESOURCES} = await import("../source/studio.ts")
    expect(WORKFLOW_STUDIO_RESOURCES.map(resource => resource.id)).toEqual([
      "workflow-runs", "workflow-definitions", "workflow-tasks", "workflow-timers", "workflow-traces",
    ])
    for (const resource of WORKFLOW_STUDIO_RESOURCES) {
      expect(resource.capability).toBeTruthy()
      expect((resource as any).list || (resource as any).detail).toBeTruthy()
    }
  })

  it("records the actor and correlation on REST-style operations", async () => {
    const {kernel} = setupKernel()
    const controller = new WorkflowController()
    await kernel.versioning.publish({name: "rest-flow", steps: [{key: "a", action: "a"}]})
    kernel.registerHandler("a", () => ({ok: true}))
    const req = {headers: {"x-tenant-id": "t1"}, state: {requestId: "req-1"}}
    const result = await controller.start({id: "user-1"} as any, {workflowName: "rest-flow", input: {}}, req) as any
    expect(result.status).toBe("completed")
    expect(result.actorId).toBe("user-1")
    expect(result.correlationId).toBe("req-1")
  })
})
