import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import {
  DEFAULT_WORKFLOW_CONFIG,
  resolveCapabilities,
  resolveWorkflowConfig,
  validateCapabilityComposition,
  validateWorkflowSecrets,
} from "../source/config.ts"
import {WORKFLOW_ERRORS, WorkflowError} from "../source/errors.ts"
import {MemoryWorkflowAdapter, validateWorkflowAdapter} from "../source/adapters/memory.ts"
import {createWorkflowKernel, WorkflowRuntime} from "../source/kernel.ts"
import {setupKernel} from "./helpers.ts"

function expectWorkflowError(fn: () => unknown, code: string): void {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(WorkflowError)
    expect((error as WorkflowError).code).toBe(code)
    return
  }
  throw new Error(`Expected ${code}`)
}

describe("configuration and capabilities", () => {
  it("normalizes canonical names, numeric codes and aliases", () => {
    expect(resolveCapabilities(["sagas"])).toEqual(["foundation", "sagas"])
    expect(resolveCapabilities("002,003,004")).toEqual(["foundation", "sagas", "compensation", "timers"])
    expect(resolveCapabilities(["sagas", "human-tasks", "approvals", "trace"])).toEqual([
      "foundation", "sagas", "human-tasks", "traces",
    ])
  })

  it("refuses unknown capabilities and missing dependencies", () => {
    expectWorkflowError(() => resolveCapabilities(["unknown"]), WORKFLOW_ERRORS.CAPABILITY_UNKNOWN.code)
    expectWorkflowError(() => resolveCapabilities(["compensation"]), WORKFLOW_ERRORS.CAPABILITY_DEPENDENCY.code)
    expectWorkflowError(() => resolveCapabilities(["timers"]), WORKFLOW_ERRORS.CAPABILITY_DEPENDENCY.code)
  })

  it("validates bounds and composition", () => {
    expectWorkflowError(
      () => resolveWorkflowConfig({policies: {retry: {maxAttempts: 0, backoffMs: 0}}}),
      WORKFLOW_ERRORS.CONFIG_INVALID.code,
    )
    expectWorkflowError(
      () => resolveWorkflowConfig({policies: {failure: "nope" as any}}),
      WORKFLOW_ERRORS.CONFIG_INVALID.code,
    )
    expect(() => validateCapabilityComposition(resolveWorkflowConfig({capabilities: ["sagas"]}))).not.toThrow()
    expectWorkflowError(
      () => validateCapabilityComposition({...DEFAULT_WORKFLOW_CONFIG, capabilities: ["foundation", "timers"]}),
      WORKFLOW_ERRORS.CAPABILITY_DEPENDENCY.code,
    )
  })

  it("fails closed when required secrets are missing", () => {
    const config = resolveWorkflowConfig({})
    expectWorkflowError(
      () => validateWorkflowSecrets(config, {}),
      WORKFLOW_ERRORS.SECRET_MISSING.code,
    )
    expect(() => validateWorkflowSecrets(config, {
      WORKFLOW_SIGNING_KEY: "a",
      WORKFLOW_ENCRYPTION_KEY: "b",
    })).not.toThrow()
  })

  it("refuses incomplete adapters and names missing operations", () => {
    expect(() => validateWorkflowAdapter(new MemoryWorkflowAdapter())).not.toThrow()
    try {
      validateWorkflowAdapter({name: "broken", version: "1", capabilities: [], transaction: async () => undefined})
      throw new Error("expected failure")
    } catch (error) {
      expect((error as WorkflowError).code).toBe(WORKFLOW_ERRORS.ADAPTER_INCOMPLETE.code)
      expect((error as WorkflowError).details?.missing).toContain("runs.findById")
    }
  })

  it("does not mount disabled capabilities", async () => {
    const {kernel} = setupKernel({
      config: {capabilities: ["foundation", "sagas"], policies: {retry: {maxAttempts: 1, backoffMs: 0}}},
    })
    await expect(kernel.timers.list()).rejects.toMatchObject({code: WORKFLOW_ERRORS.CAPABILITY_DISABLED.code})
    await expect(kernel.tasks.list()).rejects.toMatchObject({code: WORKFLOW_ERRORS.CAPABILITY_DISABLED.code})
    await expect(kernel.versioning.listVersions("x")).rejects.toMatchObject({code: WORKFLOW_ERRORS.CAPABILITY_DISABLED.code})
    await expect(kernel.traces.list("x")).rejects.toMatchObject({code: WORKFLOW_ERRORS.CAPABILITY_DISABLED.code})
    await expect(kernel.versioning.publish({name: "x", steps: [{key: "a", action: "a"}]})).resolves.toBeDefined()
    // Traces disabled: the saga still works without writing trace records.
    kernel.registerHandler("a", () => ({ok: true}))
    const run = await kernel.sagas.start("x", {})
    expect(run.status).toBe("completed")
    expect(await kernel.adapter.traces.count()).toBe(0)
  })

  it("rejects adapters that do not support active capabilities", () => {
    const adapter = new MemoryWorkflowAdapter()
    ;(adapter as any).capabilities = ["foundation", "sagas"]
    expect(() => createWorkflowKernel({capabilities: ["foundation", "sagas", "timers"]}, {
      adapter,
      validateSecrets: false,
    })).toThrow(expect.objectContaining({code: WORKFLOW_ERRORS.ADAPTER_INCOMPLETE.code}))
    WorkflowRuntime.reset()
  })
})
