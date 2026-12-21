import crypto from "node:crypto"
import type {
  WorkflowDefinition,
  WorkflowDefinitionInput,
  WorkflowOperationContext,
  WorkflowVersion,
} from "../types.ts"
import type {WorkflowKernel} from "../kernel.ts"
import {WORKFLOW_ERRORS, WorkflowError} from "../errors.ts"

function canonical(value: unknown): string {
  if (value === null || value === undefined) return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(",")}}`
  }
  return JSON.stringify(value)
}

export function checksumOf(value: unknown): string {
  return `sha256:${crypto.createHash("sha256").update(canonical(value)).digest("hex")}`
}

const NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/

export function validateDefinition(input: WorkflowDefinitionInput): void {
  const issues: string[] = []
  if (!input || typeof input !== "object") {
    throw new WorkflowError(WORKFLOW_ERRORS.DEFINITION_INVALID, {issues: ["Définition absente."]})
  }
  if (!input.name || typeof input.name !== "string" || !NAME_PATTERN.test(input.name)) {
    issues.push("name doit être un identifiant non vide (lettres, chiffres, ., _, -).")
  }
  if (!Array.isArray(input.steps) || input.steps.length === 0) {
    issues.push("steps doit contenir au moins une étape.")
  }
  const keys = new Set<string>()
  for (const [index, step] of (input.steps ?? []).entries()) {
    if (!step || typeof step !== "object") {
      issues.push(`steps[${index}] est invalide.`)
      continue
    }
    if (!step.key || typeof step.key !== "string" || !NAME_PATTERN.test(step.key)) {
      issues.push(`steps[${index}].key doit être un identifiant non vide.`)
    } else if (keys.has(step.key)) {
      issues.push(`steps[${index}].key "${step.key}" est dupliqué.`)
    } else {
      keys.add(step.key)
    }
    const type = step.type ?? "action"
    if (!["action", "human-task", "timer", "wait-signal"].includes(type)) {
      issues.push(`steps[${index}].type "${type}" est inconnu.`)
    }
    if (type === "action" && !step.action && !step.key) {
      issues.push(`steps[${index}] de type action exige une propriété action.`)
    }
    if (type === "human-task" && !step.task?.title) {
      issues.push(`steps[${index}].task.title est requis pour une tâche humaine.`)
    }
    if (type === "wait-signal" && !step.signal?.name) {
      issues.push(`steps[${index}].signal.name est requis pour une attente de signal.`)
    }
    if (type === "timer" && !step.timer?.delaySeconds && !step.timer?.dueAt) {
      issues.push(`steps[${index}].timer exige delaySeconds ou dueAt.`)
    }
    if (step.compensation && (!step.compensation.action || typeof step.compensation.action !== "string")) {
      issues.push(`steps[${index}].compensation.action est requis.`)
    }
    if (step.onFailure && !["compensate", "fail", "block"].includes(step.onFailure)) {
      issues.push(`steps[${index}].onFailure est inconnu.`)
    }
  }
  if (input.version !== undefined && (!Number.isInteger(input.version) || input.version < 1)) {
    issues.push("version doit être un entier supérieur ou égal à 1.")
  }
  if (issues.length) {
    throw new WorkflowError(WORKFLOW_ERRORS.DEFINITION_INVALID, {issues})
  }
}

export class VersioningService {
  constructor(private readonly kernel: WorkflowKernel) {}

  private assertEnabled(): void {
    if (!this.kernel.config.capabilities.includes("versioning") && !this.kernel.config.capabilities.includes("sagas")) {
      throw new WorkflowError(WORKFLOW_ERRORS.CAPABILITY_DISABLED, {capability: "versioning"})
    }
  }

  async publish(input: WorkflowDefinitionInput, ctx: WorkflowOperationContext = {}): Promise<WorkflowDefinition> {
    this.kernel.assertCapability("sagas")
    this.assertEnabled()
    validateDefinition(input)
    const tenantId = this.kernel.tenantOf(ctx)
    const adapter = this.kernel.adapter
    const policies = {...this.kernel.config.policies, ...(input.policies ?? {})}
    const existingVersions = await adapter.versions.findMany({name: input.name, tenantId})
    const sorted = existingVersions.sort((left, right) => left.version - right.version)
    const nextVersion = input.version ?? ((sorted[sorted.length - 1]?.version ?? 0) + 1)
    const checksum = checksumOf({steps: input.steps, policies})
    const existing = sorted.find(version => version.version === nextVersion)
    if (existing) {
      if (existing.checksum === checksum) {
        const current = await adapter.definitions.findOne({name: input.name, tenantId})
        if (current) return current
        return await this.getDefinition(input.name, {version: nextVersion, ...ctx}) as WorkflowDefinition
      }
      throw new WorkflowError(WORKFLOW_ERRORS.DEFINITION_CONFLICT, {
        name: input.name,
        version: nextVersion,
        hint: "Publiez une nouvelle version au lieu de modifier une version immuable.",
      })
    }
    const now = this.kernel.iso()
    for (const version of sorted.filter(item => item.status === "active")) {
      await adapter.versions.update(version.id, {status: "archived", supersededAt: now})
    }
    const status = input.status ?? "active"
    const version = await adapter.versions.create({
      definitionId: "",
      name: input.name,
      version: nextVersion,
      status,
      steps: input.steps,
      policies,
      checksum,
      activatedAt: status === "active" ? now : null,
      supersededAt: null,
      tenantId,
    })
    const current = await adapter.definitions.findOne({name: input.name, tenantId})
    let definition: WorkflowDefinition
    if (current) {
      definition = (await adapter.definitions.update(current.id, {
        title: input.title ?? current.title ?? null,
        version: nextVersion,
        status,
        steps: input.steps,
        policies,
        checksum,
        metadata: input.metadata ?? current.metadata,
      }))!
    } else {
      definition = await adapter.definitions.create({
        name: input.name,
        title: input.title ?? null,
        version: nextVersion,
        status,
        steps: input.steps,
        policies,
        checksum,
        metadata: input.metadata,
        tenantId,
      })
    }
    await adapter.versions.update(version.id, {definitionId: definition.id})
    await this.kernel.recordAudit("definition", definition.id, "publish", "allowed", ctx, {
      name: input.name,
      version: nextVersion,
      checksum,
    })
    await this.kernel.publish(this.kernel.eventsModule.WorkflowDefinitionPublished, {
      eventId: crypto.randomUUID(),
      name: input.name,
      version: nextVersion,
      checksum,
    }, ctx)
    return definition
  }

  async getDefinition(
    name: string,
    options: {version?: number} & WorkflowOperationContext = {},
  ): Promise<WorkflowDefinition | WorkflowVersion> {
    this.kernel.assertCapability("sagas")
    const tenantId = options.tenantId ?? null
    const adapter = this.kernel.adapter
    if (options.version !== undefined) {
      const version = await adapter.versions.findOne({name, version: options.version, tenantId})
      if (!version) {
        throw new WorkflowError(WORKFLOW_ERRORS.VERSION_NOT_FOUND, {name, version: options.version})
      }
      return version
    }
    const definition = await adapter.definitions.findOne({name, tenantId})
    if (!definition) {
      throw new WorkflowError(WORKFLOW_ERRORS.DEFINITION_NOT_FOUND, {name})
    }
    return definition
  }

  async listDefinitions(ctx: WorkflowOperationContext = {}): Promise<WorkflowDefinition[]> {
    this.kernel.assertCapability("sagas")
    return this.kernel.adapter.definitions.findMany({tenantId: this.kernel.tenantOf(ctx)}, {orderBy: "name", order: "asc"})
  }

  async listVersions(name: string, ctx: WorkflowOperationContext = {}): Promise<WorkflowVersion[]> {
    this.kernel.assertCapability("versioning")
    const versions = await this.kernel.adapter.versions.findMany({name, tenantId: this.kernel.tenantOf(ctx)})
    return versions.sort((left, right) => left.version - right.version)
  }

  /**
   * Explicit migration of a running execution to another definition version.
   * Every existing step key must still exist in the target version; otherwise
   * the migration is refused rather than half-applied.
   */
  async migrate(
    runId: string,
    targetVersion: number,
    ctx: WorkflowOperationContext = {},
  ): Promise<ReturnType<WorkflowKernel["sagas"]["getRun"]>> {
    this.kernel.assertCapability("versioning")
    const run = await this.kernel.sagas.getRun(runId, ctx)
    if (["completed", "failed", "compensated", "cancelled"].includes(run.status)) {
      throw new WorkflowError(WORKFLOW_ERRORS.RUN_NOT_ACTIVE, {runId, status: run.status})
    }
    const target = await this.kernel.adapter.versions.findOne({
      name: run.workflowName,
      version: targetVersion,
      tenantId: run.tenantId ?? null,
    })
    if (!target) throw new WorkflowError(WORKFLOW_ERRORS.VERSION_NOT_FOUND, {name: run.workflowName, version: targetVersion})
    const current = await this.kernel.adapter.versions.findOne({
      name: run.workflowName,
      version: run.definitionVersion,
      tenantId: run.tenantId ?? null,
    })
    const targetKeys = new Set(target.steps.map(step => step.key))
    const missing = (current?.steps ?? []).map(step => step.key).filter(key => !targetKeys.has(key))
    if (missing.length) {
      throw new WorkflowError(WORKFLOW_ERRORS.VERSION_INCOMPATIBLE, {
        runId,
        fromVersion: run.definitionVersion,
        toVersion: targetVersion,
        missingSteps: missing,
        hint: "Conservez les clés d'étapes existantes ou créez une nouvelle définition.",
      })
    }
    const updated = (await this.kernel.adapter.runs.update(run.id, {
      definitionId: target.definitionId,
      definitionVersion: target.version,
    }))!
    const existingSteps = await this.kernel.adapter.steps.findMany({runId: run.id, tenantId: run.tenantId ?? null})
    for (const [index, stepDefinition] of target.steps.entries()) {
      const existingStep = existingSteps.find(step => step.key === stepDefinition.key)
      if (existingStep) {
        if (existingStep.index !== index) {
          await this.kernel.adapter.steps.update(existingStep.id, {index})
        }
        continue
      }
      await this.kernel.adapter.steps.create({
        runId: run.id,
        key: stepDefinition.key,
        name: stepDefinition.name ?? stepDefinition.key,
        index,
        type: stepDefinition.type ?? "action",
        status: "pending",
        input: stepDefinition.input,
        output: undefined,
        error: null,
        attempts: 0,
        idempotencyKey: `${run.id}:${stepDefinition.key}:action`,
        startedAt: null,
        finishedAt: null,
        tenantId: run.tenantId ?? null,
      })
    }
    await this.kernel.recordTrace(updated, "workflow.migrated", {
      fromVersion: run.definitionVersion,
      toVersion: target.version,
    }, ctx)
    await this.kernel.recordAudit("run", run.id, "migrate", "allowed", ctx, {
      fromVersion: run.definitionVersion,
      toVersion: target.version,
    })
    await this.kernel.publish(this.kernel.eventsModule.WorkflowRunMigrated, {
      eventId: crypto.randomUUID(),
      runId: run.id,
      fromVersion: run.definitionVersion,
      toVersion: target.version,
    }, ctx)
    return updated
  }
}
