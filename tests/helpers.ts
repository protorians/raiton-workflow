import "reflect-metadata"
import {MemoryWorkflowAdapter} from "../source/adapters/memory.ts"
import {createWorkflowKernel, WorkflowKernel, WorkflowRuntime} from "../source/kernel.ts"
import type {WorkflowModuleConfigInput, WorkflowOperationContext} from "../source/types.ts"

process.env.WORKFLOW_SIGNING_KEY = "test-workflow-signing-key"
process.env.WORKFLOW_ENCRYPTION_KEY = "test-workflow-encryption-key"

export const ALL_CAPABILITIES = [
  "foundation",
  "sagas",
  "compensation",
  "timers",
  "human-tasks",
  "versioning",
  "traces",
] as const

export interface TestClock {
  value: number
  now: () => number
  advance: (seconds: number) => void
}

export function createClock(start = Date.parse("2026-01-01T00:00:00.000Z")): TestClock {
  const clock: TestClock = {
    value: start,
    now: () => clock.value,
    advance: (seconds: number) => {
      clock.value += seconds * 1000
    },
  }
  return clock
}

export function context(overrides: WorkflowOperationContext = {}): WorkflowOperationContext {
  return {
    actorId: "actor-1",
    tenantId: null,
    correlationId: "corr-1",
    ...overrides,
  }
}

export function setupKernel(options: {
  config?: WorkflowModuleConfigInput
  adapter?: MemoryWorkflowAdapter
  clock?: TestClock
} = {}): {kernel: WorkflowKernel; adapter: MemoryWorkflowAdapter; clock: TestClock} {
  WorkflowRuntime.reset()
  const adapter = options.adapter ?? new MemoryWorkflowAdapter()
  const clock = options.clock ?? createClock()
  const kernel = createWorkflowKernel({
    capabilities: [...ALL_CAPABILITIES],
    policies: {retry: {maxAttempts: 1, backoffMs: 0}},
    ...options.config,
  }, {
    adapter,
    now: clock.now,
    validateSecrets: false,
  })
  WorkflowRuntime.use(kernel)
  return {kernel, adapter, clock}
}
