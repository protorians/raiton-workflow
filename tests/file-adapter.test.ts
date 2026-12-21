import "reflect-metadata"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {afterEach, describe, expect, it} from "bun:test"
import {JsonFileWorkflowAdapter} from "../source/adapters/file.ts"
import {createWorkflowKernel, WorkflowRuntime} from "../source/kernel.ts"
import {ALL_CAPABILITIES, context, createClock} from "./helpers.ts"

let workdir: string

afterEach(() => {
  WorkflowRuntime.reset()
  if (workdir) fs.rmSync(workdir, { recursive: true, force: true })
})

function fileKernel(filePath: string, clock = createClock()) {
  const adapter = new JsonFileWorkflowAdapter(filePath)
  const kernel = createWorkflowKernel({
    capabilities: [...ALL_CAPABILITIES],
    policies: {retry: {maxAttempts: 1, backoffMs: 0}},
  }, {adapter, now: clock.now, validateSecrets: false})
  WorkflowRuntime.use(kernel)
  return {kernel, adapter, clock}
}

describe("json-file reference adapter", () => {
  it("behaves like the memory adapter for sagas and compensation", async () => {
    workdir = fs.mkdtempSync(path.join(os.tmpdir(), "raiton-workflow-file-"))
    const file = path.join(workdir, "workflow.json")
    const {kernel} = fileKernel(file)
    const calls: string[] = []
    await kernel.versioning.publish({
      name: "file-flow",
      steps: [
        {key: "a", action: "a", compensation: {action: "undo-a"}},
        {key: "b", action: "b"},
      ],
    })
    kernel.registerHandler("a", () => {
      calls.push("a")
      return {ok: true}
    })
    kernel.registerHandler("b", () => {
      calls.push("b")
      throw new Error("fail")
    })
    kernel.registerHandler("undo-a", () => {
      calls.push("undo-a")
      return {undone: true}
    })
    const run = await kernel.sagas.start("file-flow", {}, context())
    expect(run.status).toBe("compensated")
    expect(calls).toEqual(["a", "b", "undo-a"])
    expect(fs.existsSync(file)).toBe(true)
    const persisted = JSON.parse(fs.readFileSync(file, "utf-8"))
    expect(persisted.runs).toHaveLength(1)
    expect(persisted.compensations).toHaveLength(1)
  })

  it("restores durable state and timers across restarts", async () => {
    workdir = fs.mkdtempSync(path.join(os.tmpdir(), "raiton-workflow-file-"))
    const file = path.join(workdir, "workflow.json")
    const clock = createClock()
    const first = fileKernel(file, clock)
    await first.kernel.versioning.publish({
      name: "file-timer",
      steps: [
        {key: "wait", type: "timer", timer: {delaySeconds: 30}},
        {key: "done", action: "done"},
      ],
    })
    first.kernel.registerHandler("done", () => ({done: true}))
    const run = await first.kernel.sagas.start("file-timer", {}, context())
    expect(run.status).toBe("waiting")
    clock.advance(31)
    const second = fileKernel(file, clock)
    second.kernel.registerHandler("done", () => ({done: true}))
    const fired = await second.kernel.timers.processDue()
    expect(fired).toHaveLength(1)
    expect((await second.kernel.sagas.getRun(run.id, context())).status).toBe("completed")
    expect(await second.kernel.timers.processDue()).toEqual([])
  })

  it("rolls back a failed transaction snapshot", async () => {
    workdir = fs.mkdtempSync(path.join(os.tmpdir(), "raiton-workflow-file-"))
    const adapter = new JsonFileWorkflowAdapter(path.join(workdir, "workflow.json"))
    await adapter.definitions.create({name: "stable", version: 1, status: "active", steps: [], policies: {} as any, checksum: "x", tenantId: null})
    await expect(adapter.transaction(async tx => {
      await tx.definitions.create({name: "rolled-back", version: 1, status: "active", steps: [], policies: {} as any, checksum: "y", tenantId: null})
      throw new Error("abort")
    })).rejects.toThrow("abort")
    expect(await adapter.definitions.count()).toBe(1)
    const reloaded = new JsonFileWorkflowAdapter(path.join(workdir, "workflow.json"))
    expect(await reloaded.definitions.count()).toBe(1)
  })

  it("accepts injectable secrets and validation independently", async () => {
    workdir = fs.mkdtempSync(path.join(os.tmpdir(), "raiton-workflow-file-"))
    expect(() => createWorkflowKernel({
      capabilities: ["foundation", "sagas"],
    }, {
      adapter: new JsonFileWorkflowAdapter(path.join(workdir, "workflow.json")),
      validateSecrets: true,
    })).not.toThrow()
  })
})
