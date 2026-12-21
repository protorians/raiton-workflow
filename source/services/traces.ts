import type {
  Compensation,
  HumanTask,
  TimerRecord,
  WorkflowAudit,
  WorkflowOperationContext,
  WorkflowRun,
  WorkflowStep,
  WorkflowTrace,
} from "../types.ts"
import type {WorkflowKernel} from "../kernel.ts"

export interface WorkflowReplay {
  run: WorkflowRun
  events: WorkflowTrace[]
  steps: WorkflowStep[]
  compensations: Compensation[]
  tasks: HumanTask[]
  timers: TimerRecord[]
  finalStatus: string
  outputs: Record<string, unknown>
  deterministic: boolean
}

export class TracesService {
  constructor(private readonly kernel: WorkflowKernel) {}

  async list(runId: string, ctx: WorkflowOperationContext = {}): Promise<WorkflowTrace[]> {
    this.kernel.assertCapability("traces")
    const run = await this.kernel.sagas.getRun(runId, ctx)
    const traces = await this.kernel.adapter.traces.findMany({runId: run.id, tenantId: run.tenantId ?? null})
    return traces.sort((left, right) => left.seq - right.seq)
  }

  async audits(filter: Partial<WorkflowAudit> = {}, ctx: WorkflowOperationContext = {}): Promise<WorkflowAudit[]> {
    this.kernel.assertCapability("traces")
    const audits = await this.kernel.adapter.audits.findMany({
      ...filter,
      tenantId: this.kernel.tenantOf(ctx),
    })
    return audits.sort((left, right) => left.at.localeCompare(right.at))
  }

  async replay(runId: string, ctx: WorkflowOperationContext = {}): Promise<WorkflowReplay> {
    this.kernel.assertCapability("traces")
    const run = await this.kernel.sagas.getRun(runId, ctx)
    const [events, steps, compensations, tasks, timers] = await Promise.all([
      this.list(runId, ctx),
      this.kernel.adapter.steps.findMany({runId, tenantId: run.tenantId ?? null}),
      this.kernel.adapter.compensations.findMany({runId, tenantId: run.tenantId ?? null}),
      this.kernel.adapter.tasks.findMany({runId, tenantId: run.tenantId ?? null}),
      this.kernel.adapter.timers.findMany({runId, tenantId: run.tenantId ?? null}),
    ])
    steps.sort((left, right) => left.index - right.index)
    const seqs = events.map(event => event.seq)
    const monotonic = seqs.every((seq, index) => index === 0 || seq > seqs[index - 1])
    const outputs: Record<string, unknown> = {}
    for (const step of steps) {
      if (step.status === "completed") outputs[step.key] = step.output
    }
    return {
      run,
      events,
      steps,
      compensations: compensations.sort((left, right) => left.order - right.order),
      tasks,
      timers,
      finalStatus: run.status,
      outputs,
      deterministic: monotonic && Boolean(run.id),
    }
  }
}
