import fs from "node:fs"
import path from "node:path"
import {MemoryRepository} from "./memory.ts"
import {CAPABILITIES} from "../types.ts"
import type {
  BaseRecord,
  CapabilityId,
  Compensation,
  HumanTask,
  IdempotencyRecord,
  RepositoryQuery,
  SignalRecord,
  TimerRecord,
  WorkflowAdapter,
  WorkflowAudit,
  WorkflowDefinition,
  WorkflowRun,
  WorkflowStep,
  WorkflowTrace,
  WorkflowVersion,
} from "../types.ts"

type Data<T extends BaseRecord> = Omit<T, "id" | "createdAt" | "updatedAt"> & Partial<Pick<T, "id" | "createdAt" | "updatedAt">>

class JsonFileRepository<T extends BaseRecord> extends MemoryRepository<T> {
  owner!: JsonFileWorkflowAdapter
  collection = ""

  load(items: T[]): void {
    this.restore(new Map(items.map(item => [item.id, item])))
  }

  items(): T[] {
    return [...this.snapshot().values()]
  }

  override async create(data: Data<T>): Promise<T> {
    const record = await super.create(data)
    await this.owner.persist()
    return record
  }

  override async update(id: string, patch: Partial<T>): Promise<T | null> {
    const record = await super.update(id, patch)
    if (record) await this.owner.persist()
    return record
  }

  override async delete(id: string): Promise<boolean> {
    const deleted = await super.delete(id)
    if (deleted) await this.owner.persist()
    return deleted
  }

  override async clear(): Promise<void> {
    await super.clear()
    await this.owner.persist()
  }
}

/**
 * File-backed reference adapter. It uses the exact same repository contract and
 * semantics as the memory adapter, persists every mutation as JSON and supports
 * serialized snapshot transactions. Useful for local runs, demos, crash
 * recovery tests and single-process deployments without an ORM.
 */
export class JsonFileWorkflowAdapter implements WorkflowAdapter {
  readonly name = "json-file"
  readonly version = "0.1.0-beta.2"
  readonly capabilities: CapabilityId[] = [...CAPABILITIES]

  readonly definitions: JsonFileRepository<WorkflowDefinition>
  readonly versions: JsonFileRepository<WorkflowVersion>
  readonly runs: JsonFileRepository<WorkflowRun>
  readonly steps: JsonFileRepository<WorkflowStep>
  readonly compensations: JsonFileRepository<Compensation>
  readonly timers: JsonFileRepository<TimerRecord>
  readonly tasks: JsonFileRepository<HumanTask>
  readonly signals: JsonFileRepository<SignalRecord>
  readonly traces: JsonFileRepository<WorkflowTrace>
  readonly audits: JsonFileRepository<WorkflowAudit>
  readonly idempotency: JsonFileRepository<IdempotencyRecord>

  private loading = true
  private queue: Promise<unknown> = Promise.resolve()

  constructor(readonly filePath: string) {
    this.definitions = this.repository("definitions")
    this.versions = this.repository("versions")
    this.runs = this.repository("runs")
    this.steps = this.repository("steps")
    this.compensations = this.repository("compensations")
    this.timers = this.repository("timers")
    this.tasks = this.repository("tasks")
    this.signals = this.repository("signals")
    this.traces = this.repository("traces")
    this.audits = this.repository("audits")
    this.idempotency = this.repository("idempotency")
    this.load()
    this.loading = false
  }

  private repository<T extends BaseRecord>(collection: string): JsonFileRepository<T> {
    const repository = new JsonFileRepository<T>()
    repository.owner = this
    repository.collection = collection
    return repository
  }

  private collections(): Array<JsonFileRepository<any>> {
    return [
      this.definitions, this.versions, this.runs, this.steps, this.compensations,
      this.timers, this.tasks, this.signals, this.traces, this.audits, this.idempotency,
    ]
  }

  private load(): void {
    if (!fs.existsSync(this.filePath)) return
    const raw = fs.readFileSync(this.filePath, "utf-8")
    if (!raw.trim()) return
    const data = JSON.parse(raw) as Record<string, any[]>
    for (const repository of this.collections()) {
      const items = Array.isArray(data[repository.collection]) ? data[repository.collection] : []
      repository.load(items)
    }
  }

  async persist(): Promise<void> {
    if (this.loading) return
    const data: Record<string, unknown[]> = {}
    for (const repository of this.collections()) {
      data[repository.collection] = repository.items()
    }
    fs.mkdirSync(path.dirname(path.resolve(this.filePath)), {recursive: true})
    fs.writeFileSync(this.filePath, JSON.stringify(data, null, 2) + "\n", "utf-8")
  }

  async transaction<T>(fn: (adapter: WorkflowAdapter) => Promise<T>): Promise<T> {
    const run = async (): Promise<T> => {
      const repositories = this.collections()
      const snapshots = repositories.map(repository => repository.snapshot())
      try {
        const result = await fn(this)
        await this.persist()
        return result
      } catch (error) {
        repositories.forEach((repository, index) => repository.restore(snapshots[index]))
        await this.persist()
        throw error
      }
    }
    const next = this.queue.then(run, run)
    this.queue = next.then(() => undefined, () => undefined)
    return next
  }
}

export type FileRepositoryQuery = RepositoryQuery
