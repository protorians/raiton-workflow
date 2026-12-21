import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {WORKFLOW_ERRORS, WorkflowError} from "../source/errors.ts"
import {setupKernel, context} from "./helpers.ts"

describe("sagas and compensation", () => {
  it("runs steps in order and compensates in reverse order on failure", async () => {
    const {kernel} = setupKernel()
    const calls: string[] = []
    await kernel.versioning.publish({
      name: "order",
      steps: [
        {key: "reserve", action: "reserve", compensation: {action: "release-stock"}},
        {key: "charge", action: "charge", compensation: {action: "refund"}},
        {key: "ship", action: "ship"},
      ],
      policies: {failure: "compensate"},
    })
    kernel.registerHandler("reserve", () => {
      calls.push("reserve")
      return {reservationId: "r1"}
    })
    kernel.registerHandler("charge", () => {
      calls.push("charge")
      return {paymentId: "p1"}
    })
    kernel.registerHandler("ship", () => {
      calls.push("ship")
      throw new ExecutionError("carrier down")
    })
    kernel.registerHandler("release-stock", (input) => {
      calls.push(`release:${JSON.stringify(input.context.stepOutput)}`)
      return {released: true}
    })
    kernel.registerHandler("refund", (input) => {
      calls.push(`refund:${JSON.stringify(input.context.stepOutput)}`)
      return {refunded: true}
    })
    const run = await kernel.sagas.start("order", {orderId: "o1"}, context())
    expect(run.status).toBe("compensated")
    expect(run.error?.code).toBe("CARRIER_DOWN")
    expect(calls[0]).toBe("reserve")
    expect(calls[1]).toBe("charge")
    expect(calls[2]).toBe("ship")
    expect(calls[3]).toContain("refund")
    expect(calls[4]).toContain("release")
    const inspection = await kernel.sagas.inspect(run.id, context())
    expect(inspection.steps.map(step => step.status)).toEqual(["completed", "completed", "failed"])
    expect(inspection.compensations.map(comp => comp.stepKey)).toEqual(["charge", "reserve"])
    expect(inspection.compensations.every(comp => comp.status === "completed")).toBe(true)
    expect(inspection.trace.some(trace => trace.type === "workflow.compensated")).toBe(true)
    expect(inspection.trace.some(trace => trace.type === "compensation.completed")).toBe(true)
  })

  it("blocks a run when a compensation fails and allows intervention", async () => {
    const {kernel} = setupKernel()
    let failCompensation = true
    await kernel.versioning.publish({
      name: "blocked-flow",
      steps: [
        {key: "a", action: "a", compensation: {action: "undo-a"}},
        {key: "b", action: "b", compensation: {action: "undo-b"}},
        {key: "c", action: "c"},
      ],
    })
    kernel.registerHandler("a", () => ({a: 1}))
    kernel.registerHandler("b", () => ({b: 2}))
    kernel.registerHandler("c", () => {
      throw new Error("boom")
    })
    kernel.registerHandler("undo-a", () => ({undone: "a"}))
    kernel.registerHandler("undo-b", () => {
      if (failCompensation) throw new Error("undo-b failed")
      return {undone: "b"}
    })
    const run = await kernel.sagas.start("blocked-flow", {}, context())
    expect(run.status).toBe("blocked")
    expect(run.error?.code).toBe(WORKFLOW_ERRORS.COMPENSATION_FAILED.code)
    const events = kernel.events.published()
    expect(events.some(event => event.name === "workflow.compensation.failed")).toBe(true)
    expect(events.some(event => event.name === "workflow.run.blocked")).toBe(true)
    failCompensation = false
    const resumed = await kernel.sagas.resume(run.id, context())
    expect(resumed.status).toBe("compensated")
  })

  it("retries failing steps idempotently and never re-invokes a completed step", async () => {
    const {kernel} = setupKernel()
    let calls = 0
    await kernel.versioning.publish({
      name: "retry-flow",
      steps: [{key: "charge", action: "charge", retry: {maxAttempts: 3, backoffMs: 0}}],
      policies: {failure: "fail"},
    })
    kernel.registerHandler("charge", () => {
      calls += 1
      if (calls < 3) throw new Error("temporary")
      return {ok: true}
    })
    const run = await kernel.sagas.start("retry-flow", {amount: 10}, context())
    expect(run.status).toBe("completed")
    expect(calls).toBe(3)
    const step = (await kernel.adapter.steps.findMany({runId: run.id}))[0]
    expect(step.attempts).toBe(3)
    // Replaying a terminal run is a no-op.
    const again = await kernel.sagas.executeRun(run.id, context())
    expect(again.status).toBe("completed")
    expect(calls).toBe(3)
  })

  it("reuses a persisted idempotency result after a crash between effect and transition", async () => {
    const {kernel, adapter} = setupKernel()
    let calls = 0
    await kernel.versioning.publish({
      name: "crash-flow",
      steps: [{key: "effect", action: "effect"}],
    })
    kernel.registerHandler("effect", () => {
      calls += 1
      return {effect: "done"}
    })
    const definition = await kernel.versioning.getDefinition("crash-flow")
    const run = await adapter.runs.create({
      workflowName: "crash-flow",
      definitionId: definition.id,
      definitionVersion: definition.version,
      status: "running",
      input: {},
      context: {results: {}},
      currentStep: "effect",
      currentStepIndex: 0,
      error: null,
      startedAt: kernel.iso(),
      finishedAt: null,
      deadlineAt: new Date(kernel.now() + 60_000).toISOString(),
      tenantId: null,
    })
    await adapter.steps.create({
      runId: run.id,
      key: "effect",
      name: "effect",
      index: 0,
      type: "action",
      status: "running",
      attempts: 1,
      idempotencyKey: `${run.id}:effect:action`,
      startedAt: kernel.iso(),
      finishedAt: null,
      error: null,
      tenantId: null,
    })
    await adapter.idempotency.create({
      key: `${run.id}:effect:action`,
      operation: "effect",
      status: "completed",
      result: {effect: "cached"},
      tenantId: null,
    })
    const resumed = await kernel.sagas.executeRun(run.id, context())
    expect(resumed.status).toBe("completed")
    expect(resumed.output).toEqual({effect: "cached"})
    expect(calls).toBe(0)
  })

  it("preserves step results in the run context across crash recovery", async () => {
    const {kernel} = setupKernel()
    await kernel.versioning.publish({
      name: "recover-flow",
      steps: [
        {key: "wait", type: "wait-signal", signal: {name: "go"}},
        {key: "finish", action: "finish"},
      ],
    })
    kernel.registerHandler("finish", (input) => ({received: (input.context.results as any).wait}))
    const run = await kernel.sagas.start("recover-flow", {}, context())
    expect(run.status).toBe("waiting")
    await kernel.sagas.recover()
    expect((await kernel.sagas.getRun(run.id, context())).status).toBe("waiting")
    await kernel.sagas.signal(run.id, "go", {approved: true}, context())
    const completed = await kernel.sagas.getRun(run.id, context())
    expect(completed.status).toBe("completed")
    expect(completed.output).toEqual({received: {approved: true}})
  })

  it("buffers signals or rejects them according to the policy", async () => {
    const {kernel} = setupKernel()
    await kernel.versioning.publish({
      name: "signal-flow",
      steps: [{key: "wait", type: "wait-signal", signal: {name: "approve"}}],
      policies: {signalPolicy: "buffer"},
    })
    const run = await kernel.sagas.start("signal-flow", {}, context())
    expect(run.status).toBe("waiting")
    const buffered = await kernel.sagas.signal(run.id, "other", {x: 1}, context())
    expect(buffered.status).toBe("pending")
    const consumed = await kernel.sagas.signal(run.id, "approve", {ok: true}, context())
    expect(consumed.status).toBe("consumed")
    expect((await kernel.sagas.getRun(run.id, context())).status).toBe("completed")

    const rejecting = setupKernel()
    await rejecting.kernel.versioning.publish({
      name: "strict-flow",
      steps: [{key: "wait", type: "wait-signal", signal: {name: "approve"}}],
      policies: {signalPolicy: "reject"},
    })
    const strictRun = await rejecting.kernel.sagas.start("strict-flow", {}, context())
    await expect(rejecting.kernel.sagas.signal(strictRun.id, "other", {}, context()))
      .rejects.toMatchObject({code: WORKFLOW_ERRORS.SIGNAL_REJECTED.code})
  })

  it("keeps idempotent start when the same key is replayed", async () => {
    const {kernel} = setupKernel()
    await kernel.versioning.publish({name: "idem-flow", steps: [{key: "a", action: "a"}]})
    kernel.registerHandler("a", () => ({ok: true}))
    const first = await kernel.sagas.start("idem-flow", {}, context(), {idempotencyKey: "key-1"})
    const second = await kernel.sagas.start("idem-flow", {}, context(), {idempotencyKey: "key-1"})
    expect(second.id).toBe(first.id)
  })

  it("stops executions that exceed maxSteps", async () => {
    const {kernel} = setupKernel()
    await kernel.versioning.publish({
      name: "too-long",
      steps: [{key: "a", action: "a"}, {key: "b", action: "b"}],
      policies: {maxSteps: 1, failure: "fail"},
    })
    kernel.registerHandler("a", () => ({a: 1}))
    kernel.registerHandler("b", () => ({b: 2}))
    const run = await kernel.sagas.start("too-long", {}, context())
    expect(run.status).toBe("failed")
    expect(run.error?.code).toBe(WORKFLOW_ERRORS.STEP_LIMIT.code)
  })

  it("validates definitions", async () => {
    const {kernel} = setupKernel()
    await expect(kernel.versioning.publish({name: "bad", steps: []}))
      .rejects.toMatchObject({code: WORKFLOW_ERRORS.DEFINITION_INVALID.code})
    await expect(kernel.versioning.publish({
      name: "dup",
      steps: [{key: "a", action: "a"}, {key: "a", action: "b"}],
    })).rejects.toMatchObject({code: WORKFLOW_ERRORS.DEFINITION_INVALID.code})
  })
})

describe("versioning", () => {
  it("keeps running executions on their version and migrates explicitly", async () => {
    const {kernel} = setupKernel()
    await kernel.versioning.publish({
      name: "versioned",
      steps: [
        {key: "a", action: "a"},
        {key: "wait", type: "wait-signal", signal: {name: "go"}},
      ],
    })
    kernel.registerHandler("a", () => ({a: 1}))
    const run = await kernel.sagas.start("versioned", {}, context())
    expect(run.definitionVersion).toBe(1)
    const v2 = await kernel.versioning.publish({
      name: "versioned",
      steps: [
        {key: "a", action: "a"},
        {key: "wait", type: "wait-signal", signal: {name: "go"}},
        {key: "c", action: "c"},
      ],
    })
    expect(v2.version).toBe(2)
    expect((await kernel.sagas.getRun(run.id, context())).definitionVersion).toBe(1)
    const migrated = await kernel.versioning.migrate(run.id, 2, context())
    expect(migrated.definitionVersion).toBe(2)
    kernel.registerHandler("c", () => ({c: 3}))
    await kernel.sagas.signal(run.id, "go", {}, context())
    const completed = await kernel.sagas.getRun(run.id, context())
    expect(completed.status).toBe("completed")
    expect(completed.output).toEqual({c: 3})
    expect(completed.definitionVersion).toBe(2)
  })

  it("refuses migrations that remove step keys", async () => {
    const {kernel} = setupKernel()
    await kernel.versioning.publish({
      name: "migrate-conflict",
      steps: [{key: "wait", type: "wait-signal", signal: {name: "go"}}, {key: "b", action: "b"}],
    })
    const run = await kernel.sagas.start("migrate-conflict", {}, context())
    await kernel.versioning.publish({
      name: "migrate-conflict",
      steps: [{key: "wait", type: "wait-signal", signal: {name: "go"}}],
    })
    await expect(kernel.versioning.migrate(run.id, 2, context()))
      .rejects.toMatchObject({code: WORKFLOW_ERRORS.VERSION_INCOMPATIBLE.code})
  })

  it("treats identical republish as idempotent and rejects mutations", async () => {
    const {kernel} = setupKernel()
    const definition = {name: "immutable", steps: [{key: "a", action: "a"}]}
    const v1 = await kernel.versioning.publish(definition)
    const same = await kernel.versioning.publish({...definition, version: 1})
    expect(same.id).toBe(v1.id)
    await expect(kernel.versioning.publish({name: "immutable", version: 1, steps: [{key: "a", action: "changed"}]}))
      .rejects.toMatchObject({code: WORKFLOW_ERRORS.DEFINITION_CONFLICT.code})
  })
})

describe("multi-tenant isolation and audit", () => {
  it("never leaks runs, traces, tasks or audits across tenants", async () => {
    const {kernel} = setupKernel({config: {multiTenant: true}})
    await kernel.versioning.publish({
      name: "tenant-flow",
      steps: [{key: "wait", type: "wait-signal", signal: {name: "go"}}],
    }, context({tenantId: "tenant-a"}))
    const run = await kernel.sagas.start("tenant-flow", {secret: "token-123"}, context({tenantId: "tenant-a"}))
    expect(run.tenantId).toBe("tenant-a")
    await expect(kernel.sagas.getRun(run.id, context({tenantId: "tenant-b"})))
      .rejects.toMatchObject({code: WORKFLOW_ERRORS.RUN_NOT_FOUND.code})
    await expect(kernel.sagas.getRun(run.id, {actorId: "x", tenantId: null}))
      .rejects.toMatchObject({code: WORKFLOW_ERRORS.TENANT_FORBIDDEN.code})
    expect(await kernel.sagas.listRuns({}, context({tenantId: "tenant-b"}))).toEqual([])
    await expect(kernel.traces.list(run.id, context({tenantId: "tenant-b"})))
      .rejects.toMatchObject({code: WORKFLOW_ERRORS.RUN_NOT_FOUND.code})
    expect(await kernel.traces.audits({}, context({tenantId: "tenant-b"}))).toEqual([])
  })

  it("produces audit evidence and redacts secrets in events and traces", async () => {
    const {kernel} = setupKernel()
    await kernel.versioning.publish({name: "audit-flow", steps: [{key: "a", action: "a"}]})
    kernel.registerHandler("a", (input) => ({tokenReceived: (input.input as any).password, ok: true}))
    const run = await kernel.sagas.start("audit-flow", {password: "super-secret", user: "alice"}, context())
    expect(run.status).toBe("completed")
    const audits = await kernel.traces.audits({resourceId: run.id}, context())
    expect(audits.some(audit => audit.action === "start" && audit.actorId === "actor-1" && audit.correlationId === "corr-1")).toBe(true)
    const events = JSON.stringify(kernel.events.published())
    expect(events).not.toContain("super-secret")
    expect(events).not.toContain("test-workflow-signing-key")
    const traces = JSON.stringify(await kernel.traces.list(run.id, context()))
    expect(traces).not.toContain("super-secret")
    // Event envelopes are timestamped and attributable.
    const started = kernel.events.published().find(event => event.name === "workflow.run.started")!
    expect(started.occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(started.metadata.actorId).toBe("actor-1")
    expect(started.metadata.correlationId).toBe("corr-1")
  })

  it("replays an execution deterministically with ordered traces", async () => {
    const {kernel} = setupKernel()
    await kernel.versioning.publish({name: "replay-flow", steps: [{key: "a", action: "a"}]})
    kernel.registerHandler("a", () => ({value: 42}))
    const run = await kernel.sagas.start("replay-flow", {}, context())
    const replay = await kernel.traces.replay(run.id, context())
    expect(replay.deterministic).toBe(true)
    expect(replay.finalStatus).toBe("completed")
    expect(replay.outputs).toEqual({a: {value: 42}})
    expect(replay.events.map(event => event.seq)).toEqual([...replay.events.map(event => event.seq)].sort((a, b) => a - b))
  })
})

describe("ecosystem hooks", () => {
  it("signs traces and forwards audit evidence to compliance hooks", async () => {
    const {MemoryWorkflowAdapter} = await import("../source/adapters/memory.ts")
    const {createWorkflowKernel} = await import("../source/kernel.ts")
    const evidence: any[] = []
    const signed: any[] = []
    const kernel = createWorkflowKernel({
      capabilities: ["foundation", "sagas", "traces"],
      policies: {retry: {maxAttempts: 1, backoffMs: 0}},
    }, {
      adapter: new MemoryWorkflowAdapter(),
      validateSecrets: false,
      hooks: {
        vault: {
          sign: (value) => {
            signed.push(value)
            return "sig-test"
          },
        },
        compliance: {
          evidence: (entry) => {
            evidence.push(entry)
          },
        },
      },
    })
    await kernel.versioning.publish({name: "hook-flow", steps: [{key: "a", action: "a"}]})
    kernel.registerHandler("a", () => ({ok: true}))
    const run = await kernel.sagas.start("hook-flow", {}, context())
    expect(run.status).toBe("completed")
    expect(signed.length).toBeGreaterThan(0)
    const traces = await kernel.traces.list(run.id, context())
    expect(traces.some(trace => (trace.data as any)?.signature === "sig-test")).toBe(true)
    expect(evidence.some(entry => entry.resourceType === "run" && entry.action === "start")).toBe(true)
    expect(evidence.some(entry => entry.action === "complete")).toBe(true)
    expect(kernel.hooks.agents).toBeUndefined()
  })
})

class ExecutionError extends Error {
  code = "CARRIER_DOWN"
}
