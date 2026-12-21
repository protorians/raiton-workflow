import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {createWorkflowKernel, WorkflowRuntime} from "../source/kernel.ts"
import {MemoryWorkflowAdapter} from "../source/adapters/memory.ts"
import {WORKFLOW_ERRORS} from "../source/errors.ts"
import {ALL_CAPABILITIES, context, createClock, setupKernel} from "./helpers.ts"

describe("durable timers", () => {
  it("fires due timers once with an injectable clock and resumes the run", async () => {
    const {kernel, clock} = setupKernel()
    const calls: string[] = []
    await kernel.versioning.publish({
      name: "timer-flow",
      steps: [
        {key: "deadline", type: "timer", timer: {delaySeconds: 60, kind: "deadline"}},
        {key: "after", action: "after"},
      ],
    })
    kernel.registerHandler("after", (input) => {
      calls.push("after")
      return {fired: (input.context.results as any).deadline}
    })
    const run = await kernel.sagas.start("timer-flow", {}, context())
    expect(run.status).toBe("waiting")
    const timers = await kernel.timers.list({runId: run.id}, context())
    expect(timers).toHaveLength(1)
    expect(timers[0].dueAt).toBe(new Date(clock.value + 60_000).toISOString())
    expect(await kernel.timers.processDue()).toEqual([])
    clock.advance(61)
    const fired = await kernel.timers.processDue()
    expect(fired).toHaveLength(1)
    expect(fired[0].status).toBe("fired")
    expect(fired[0].attempts).toBe(1)
    const completed = await kernel.sagas.getRun(run.id, context())
    expect(completed.status).toBe("completed")
    expect(calls).toEqual(["after"])
    // A second scan never triggers the same timer again.
    expect(await kernel.timers.processDue()).toEqual([])
    const inspection = await kernel.sagas.inspect(run.id, context())
    expect(inspection.trace.filter(trace => trace.type === "timer.fired")).toHaveLength(1)
    expect(kernel.events.published().filter(event => event.name === "workflow.timer.fired")).toHaveLength(1)
  })

  it("restores pending timers after a restart without double firing", async () => {
    const adapter = new MemoryWorkflowAdapter()
    const clock = createClock()
    const first = setupKernel({adapter, clock})
    await first.kernel.versioning.publish({
      name: "restart-flow",
      steps: [
        {key: "wait", type: "timer", timer: {delaySeconds: 10}},
        {key: "done", action: "done"},
      ],
    })
    first.kernel.registerHandler("done", () => ({done: true}))
    const run = await first.kernel.sagas.start("restart-flow", {}, context())
    expect(run.status).toBe("waiting")
    clock.advance(11)
    const second = createWorkflowKernel({
      capabilities: [...ALL_CAPABILITIES],
      policies: {retry: {maxAttempts: 1, backoffMs: 0}},
    }, {adapter, now: clock.now, validateSecrets: false})
    second.registerHandler("done", () => ({done: true}))
    WorkflowRuntime.use(second)
    const fired = await second.timers.processDue()
    expect(fired).toHaveLength(1)
    expect((await second.sagas.getRun(run.id, context())).status).toBe("completed")
    expect(await second.timers.processDue()).toEqual([])
  })

  it("deduplicates timers by key", async () => {
    const {kernel, clock} = setupKernel()
    const dueAt = new Date(clock.value + 5000).toISOString()
    const first = await kernel.timers.schedule({key: "unique", dueAt}, context())
    const second = await kernel.timers.schedule({key: "unique", dueAt}, context())
    expect(second.id).toBe(first.id)
    await expect(kernel.timers.schedule({key: "unique", dueAt: new Date(clock.value + 9000).toISOString()}, context()))
      .rejects.toMatchObject({code: WORKFLOW_ERRORS.TIMER_CONFLICT.code})
  })
})

describe("human tasks", () => {
  it("creates a task with assignment, form, deadline and escalation, then resumes on decision", async () => {
    const {kernel} = setupKernel()
    const seen: any[] = []
    await kernel.versioning.publish({
      name: "approval-flow",
      steps: [
        {
          key: "approval",
          type: "human-task",
          task: {
            title: "Approve refund",
            description: "Check the request",
            role: "finance",
            form: {fields: [{key: "amount", label: "Amount", type: "number", required: true}]},
            dueInSeconds: 120,
            escalation: {type: "reassign", assignee: "finance-lead", afterSeconds: 60},
          },
        },
        {key: "finalize", action: "finalize"},
      ],
    })
    kernel.registerHandler("finalize", (input) => {
      seen.push(input.context.results)
      return {finalized: true}
    })
    const run = await kernel.sagas.start("approval-flow", {}, context())
    expect(run.status).toBe("waiting")
    const tasks = await kernel.tasks.list({runId: run.id}, context())
    expect(tasks).toHaveLength(1)
    expect(tasks[0].title).toBe("Approve refund")
    expect(tasks[0].role).toBe("finance")
    expect(tasks[0].form?.fields[0].key).toBe("amount")
    expect(tasks[0].dueAt).toBeTruthy()
    expect(tasks[0].escalation?.type).toBe("reassign")
    expect(tasks[0].status).toBe("assigned")
    const decided = await kernel.tasks.decide(tasks[0].id, {decision: "approved", output: {amount: 100}}, {
      ...context(),
      actorId: "manager-1",
    })
    expect(decided.status).toBe("completed")
    expect(decided.decidedBy).toBe("manager-1")
    expect(decided.decidedAt).toBeTruthy()
    const completed = await kernel.sagas.getRun(run.id, context())
    expect(completed.status).toBe("completed")
    expect(seen).toEqual([{approval: {amount: 100}}])
    const inspection = await kernel.sagas.inspect(run.id, context())
    expect(inspection.trace.some(trace => trace.type === "task.completed")).toBe(true)
    expect(inspection.trace.some(trace => trace.type === "task.created")).toBe(true)
    expect(decided.decision?.decision).toBe("approved")
  })

  it("escalates an expired task to the declared assignment and keeps resuming", async () => {
    const {kernel, clock} = setupKernel()
    await kernel.versioning.publish({
      name: "escalation-flow",
      steps: [
        {
          key: "review",
          type: "human-task",
          task: {
            title: "Review",
            assignee: "level-1",
            dueInSeconds: 30,
            escalation: {type: "reassign", assignee: "level-2", afterSeconds: 40},
          },
        },
      ],
    })
    const run = await kernel.sagas.start("escalation-flow", {}, context())
    const task = (await kernel.tasks.list({runId: run.id}, context()))[0]
    clock.advance(31)
    await kernel.timers.processDue()
    const escalated = await kernel.tasks.get(task.id, context())
    expect(escalated.status).toBe("assigned")
    expect(escalated.assignee).toBe("level-2")
    expect(escalated.escalationCount).toBe(1)
    expect(escalated.dueAt).toBe(new Date(clock.value + 40_000).toISOString())
    const inspection = await kernel.sagas.inspect(run.id, context())
    expect(inspection.trace.some(trace => trace.type === "task.escalated")).toBe(true)
    expect((await kernel.sagas.getRun(run.id, context())).status).toBe("waiting")
    await kernel.tasks.decide(task.id, {decision: "approved"}, context())
    expect((await kernel.sagas.getRun(run.id, context())).status).toBe("completed")
  })

  it("cancels the workflow when the escalation policy says cancel", async () => {
    const {kernel, clock} = setupKernel()
    await kernel.versioning.publish({
      name: "cancel-flow",
      steps: [{
        key: "review",
        type: "human-task",
        task: {title: "Review", dueInSeconds: 10, escalation: {type: "cancel"}},
      }],
    })
    const run = await kernel.sagas.start("cancel-flow", {}, context())
    const task = (await kernel.tasks.list({runId: run.id}, context()))[0]
    clock.advance(11)
    await kernel.timers.processDue()
    const expired = await kernel.tasks.get(task.id, context())
    expect(expired.status).toBe("expired")
    const cancelled = await kernel.sagas.getRun(run.id, context())
    expect(cancelled.status).toBe("cancelled")
    const events = kernel.events.published()
    expect(events.some(event => event.name === "workflow.task.expired")).toBe(true)
    expect(events.some(event => event.name === "workflow.run.completed" && event.payload.status === "cancelled")).toBe(true)
    await expect(kernel.tasks.decide(task.id, {decision: "approved"}, context()))
      .rejects.toMatchObject({code: WORKFLOW_ERRORS.TASK_EXPIRED.code})
  })

  it("blocks the run when an expired task has no escalation", async () => {
    const {kernel, clock} = setupKernel()
    await kernel.versioning.publish({
      name: "blocked-task-flow",
      steps: [{key: "review", type: "human-task", task: {title: "Review", dueInSeconds: 10}}],
    })
    const run = await kernel.sagas.start("blocked-task-flow", {}, context())
    clock.advance(11)
    await kernel.timers.processDue()
    const blocked = await kernel.sagas.getRun(run.id, context())
    expect(blocked.status).toBe("blocked")
    expect(blocked.error?.code).toBe(WORKFLOW_ERRORS.TASK_EXPIRED.code)
  })

  it("is idempotent on identical decisions and refuses conflicting ones", async () => {
    const {kernel} = setupKernel()
    await kernel.versioning.publish({
      name: "idem-task",
      steps: [{key: "review", type: "human-task", task: {title: "Review"}}],
    })
    const run = await kernel.sagas.start("idem-task", {}, context())
    const task = (await kernel.tasks.list({runId: run.id}, context()))[0]
    const first = await kernel.tasks.decide(task.id, {decision: "approved"}, context())
    const same = await kernel.tasks.decide(task.id, {decision: "approved"}, context())
    expect(same.id).toBe(first.id)
    await expect(kernel.tasks.decide(task.id, {decision: "rejected"}, context()))
      .rejects.toMatchObject({code: WORKFLOW_ERRORS.TASK_ALREADY_DECIDED.code})
  })
})
