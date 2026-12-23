import "reflect-metadata"
import {beforeEach, describe, expect, it} from "bun:test"
import {Application, PluginScope, RaitonConfig} from "raiton/core"
import {MemoryWorkflowAdapter} from "../source/adapters/memory.ts"
import {WorkflowPlugin, workflowHealth} from "../source/plugin.ts"
import {setWorkflowAdapter, WorkflowRuntime} from "../source/kernel.ts"
import {ALL_CAPABILITIES} from "./helpers.ts"

beforeEach(() => {
  WorkflowRuntime.reset()
  setWorkflowAdapter(null)
  RaitonConfig.reset()
})

describe("WorkflowPlugin", () => {
  it("configures the runtime, adapter and health report", async () => {
    const adapter = new MemoryWorkflowAdapter()
    ;(RaitonConfig.current as any).set("workflow", {
      enabled: true,
      module: {
        capabilities: [...ALL_CAPABILITIES],
        policies: {retry: {maxAttempts: 1, backoffMs: 0}},
      },
    })
    setWorkflowAdapter(adapter)
    const scope = new PluginScope()
    await new WorkflowPlugin().setup(scope)
    const kernel = WorkflowRuntime.current!
    expect(kernel).toBeTruthy()
    expect(kernel.adapter.name).toBe("memory")
    const health = await workflowHealth(kernel)
    expect(health.adapter).toBe("memory")
    expect(health.adapterVersion).toBe("0.1.0-beta.2")
    expect(health.capabilities).toEqual([...ALL_CAPABILITIES])
    expect(health.checks.some(check => check.name.startsWith("secret:"))).toBe(true)
    expect(health.checks.find(check => check.name === "secret:WORKFLOW_SIGNING_KEY")?.status).toBe("pass")
  })

  it("refuses missing secrets when the module is enabled (fail-closed)", async () => {
    const previous = process.env.WORKFLOW_SIGNING_KEY
    delete process.env.WORKFLOW_SIGNING_KEY
    try {
      ;(RaitonConfig.current as any).set("workflow", {
        enabled: true,
        module: {capabilities: ["sagas"]},
      })
      await expect(new WorkflowPlugin().setup(new PluginScope())).rejects.toMatchObject({
        code: "WORKFLOW_SECRET_MISSING",
      })
    } finally {
      process.env.WORKFLOW_SIGNING_KEY = previous
    }
  })

  it("reports an unhealthy diagnostic when no kernel is configured", async () => {
    const health = await workflowHealth(null)
    expect(health.status).toBe("unhealthy")
    expect(health.checks[0].remediation).toContain("WorkflowPlugin")
  })

  it("returns a success report on a healthy installation", async () => {
    const {kernel} = (await import("./helpers.ts")).setupKernel()
    const health = await workflowHealth(kernel)
    expect(health.status).toBe("healthy")
    expect(health.pendingMigrations).toEqual([])
  })
})
