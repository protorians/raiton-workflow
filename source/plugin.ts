import "reflect-metadata"
import fs from "node:fs"
import path from "node:path"
import {pathToFileURL} from "node:url"
import {Plugin} from "raiton/framework"
import {Application, EventBus, RaitonConfig, type PluginScope} from "raiton/core"
import {
  loadModuleConfig,
  normalizeCapability,
  resolveWorkflowConfig,
  validateCapabilityComposition,
  validateWorkflowSecrets,
} from "./config.ts"
import {MemoryWorkflowAdapter} from "./adapters/memory.ts"
import {WORKFLOW_ERRORS, WorkflowError} from "./errors.ts"
import {getWorkflowAdapter, getWorkflowKernel, setWorkflowAdapter, WorkflowKernel, WorkflowRuntime} from "./kernel.ts"
import type {
  CapabilityId,
  WorkflowAdapter,
  WorkflowHealthCheck,
  WorkflowHealthReport,
  WorkflowModuleConfigInput,
} from "./types.ts"

let lastKernel: WorkflowKernel | null = getWorkflowKernel()
let pendingMigrations: string[] = []

async function generatedAdapter(config: ReturnType<typeof resolveWorkflowConfig>, project: Record<string, any>): Promise<WorkflowAdapter | undefined> {
  const orm = config.persistence.orm
  if (!orm) return undefined
  const candidates = [
    path.join("source", "workflow", "persistence", orm, "adapter.ts"),
    path.join(config.persistence.directory, "workflow", "persistence", orm, "adapter.ts"),
    path.join("source", "workflow", "persistence", "adapter.ts"),
  ]
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue
    try {
      const module = await import(pathToFileURL(path.resolve(candidate)).href)
      const factoryName = Object.keys(module).find(key => /^create.*WorkflowAdapter$/.test(key))
      const token = (typeof project.orm === "string" ? project.orm : project.orm?.token) ?? orm
      const provider = Application.container.get(token) as any
      const db = provider?.db ?? provider?.client ?? provider?.connection ?? provider
      if (module.default && typeof module.default.transaction === "function") return module.default as WorkflowAdapter
      if (factoryName && typeof module[factoryName] === "function") {
        if (!db) {
          throw new Error(`Le provider ORM "${token}" est introuvable dans le conteneur.`)
        }
        const adapter = module[factoryName](db)
        if (adapter && typeof adapter.transaction === "function") return adapter as WorkflowAdapter
      }
      throw new Error(`Le fichier ${candidate} n'expose pas de fabrique d'adaptateur.`)
    } catch (error: any) {
      throw new WorkflowError(WORKFLOW_ERRORS.ADAPTER_INCOMPLETE, {
        file: candidate,
        message: error?.message ?? String(error),
        hint: "Générez l'adaptateur ORM et vérifiez le token du provider.",
      })
    }
  }
  return undefined
}

async function moduleConfig(project: Record<string, any>): Promise<WorkflowModuleConfigInput> {
  const workflow = project.workflow ?? {}
  const nested = workflow.module ?? project.workflowModule ?? {}
  const adapter = workflow.adapter
  if (adapter && typeof adapter === "object" && typeof adapter.transaction === "function") {
    setWorkflowAdapter(adapter as WorkflowAdapter)
  }
  let fileConfig: WorkflowModuleConfigInput | null = null
  try {
    fileConfig = await loadModuleConfig(process.cwd())
  } catch {
    fileConfig = null
  }
  return {...(fileConfig ?? {}), ...nested} as WorkflowModuleConfigInput
}

/**
 * Idempotent module plugin. It configures the workflow runtime, exposes the
 * health report and publishes lifecycle events. It creates no second router,
 * no second scheduler and no second event bus.
 */
@Plugin({name: "raiton-workflow"})
export class WorkflowPlugin {
  async setup(scope: PluginScope): Promise<void> {
    const project = RaitonConfig.toObject() as Record<string, any>
    const input = await moduleConfig(project)
    const config = resolveWorkflowConfig(input)
    validateCapabilityComposition(config)
    const enabled = Boolean(project.workflow?.enabled)
    if (enabled) validateWorkflowSecrets(config)

    const configuredAdapter = await generatedAdapter(config, project)
    if (!configuredAdapter && config.persistence.orm && process.env.NODE_ENV === "production") {
      throw new WorkflowError(WORKFLOW_ERRORS.ADAPTER_MISSING, {
        orm: config.persistence.orm,
        hint: "Générez l'adaptateur ou fournissez-le via workflow.adapter / setWorkflowAdapter().",
      })
    }
    const adapter = configuredAdapter ?? getWorkflowAdapter()
    const kernel = new WorkflowKernel(config, adapter, undefined, project.workflow?.hooks ?? {})
    try {
      kernel.events.setHost((definition, payload, metadata) => EventBus.current.publish(definition, payload, metadata) as any)
    } catch {
      // The host event bus may not be configured outside a full Raiton app.
    }
    lastKernel = kernel
    WorkflowRuntime.use(kernel)
    pendingMigrations = pendingMigrationList(config)

    if (typeof (scope as any).use === "function") {
      scope.use(async ({context, next}: any) => {
        context.state.workflowModule = {
          name: "@raiton/workflow",
          capabilities: config.capabilities,
          adapter: kernel.adapter.name,
        }
        return next()
      })
    }
    scope.addHook("onStart", async () => {
      await kernel.publish(kernel.eventsModule.WorkflowStarted, {
        eventId: crypto.randomUUID(),
        capabilities: config.capabilities,
        adapter: kernel.adapter.name,
      }, {})
    })
  }
}

function pendingMigrationList(config: ReturnType<typeof resolveWorkflowConfig>): string[] {
  const orm = config.persistence.orm
  if (!orm) return []
  const manifestPath = path.join(process.cwd(), config.persistence.manifest)
  if (!fs.existsSync(manifestPath)) return [`${orm}:initial`]
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"))
    const missing = config.capabilities.filter(capability => !Array.isArray(manifest.capabilities) || !manifest.capabilities.includes(capability))
    return missing.map(capability => `${orm}:${capability}`)
  } catch {
    return [`${orm}:manifest-invalid`]
  }
}

export async function workflowHealth(kernel: WorkflowKernel | null = WorkflowRuntime.current ?? lastKernel): Promise<WorkflowHealthReport> {
  const checks: WorkflowHealthCheck[] = []
  if (!kernel) {
    return {
      status: "unhealthy",
      adapter: "none",
      adapterVersion: "none",
      capabilities: [],
      pendingMigrations: [],
      checks: [{
        name: "kernel",
        status: "fail",
        message: "Kernel non configuré",
        remediation: "Montez WorkflowPlugin ou appelez WorkflowRuntime.configure().",
      }],
    }
  }
  const supported = kernel.adapter.capabilities.map(capability => normalizeCapability(capability) as CapabilityId)
  for (const capability of kernel.config.capabilities) {
    if (!supported.includes(capability)) {
      checks.push({
        name: `capability:${capability}`,
        status: "fail",
        message: "Capacité non prise en charge par l'adaptateur",
        remediation: "Régénérez l'adaptateur pour cette capacité ou désactivez-la.",
      })
    } else {
      checks.push({name: `capability:${capability}`, status: "pass"})
    }
  }
  for (const [label, name] of [
    ["signature", kernel.config.secrets.signingKeyEnv],
    ["chiffrement", kernel.config.secrets.encryptionKeyEnv],
  ] as const) {
    checks.push(process.env[name]
      ? {name: `secret:${name}`, status: "pass"}
      : {
        name: `secret:${name}`,
        status: "fail",
        message: `Secret de ${label} absent`,
        remediation: `Définissez ${name} dans l'environnement.`,
      })
  }
  const migrations = pendingMigrationList(kernel.config)
  if (migrations.length) {
    checks.push({
      name: "migrations",
      status: "warn",
      message: `Migrations en attente: ${migrations.join(", ")}`,
      remediation: `Exécutez \`raiton workflow generate --orm ${kernel.config.persistence.orm ?? "generic"}\` (aucune application automatique en production).`,
    })
  } else if (kernel.config.persistence.orm) {
    checks.push({name: "migrations", status: "pass"})
  }
  const runs = await kernel.adapter.runs.findMany()
  const blocked = runs.filter(run => run.status === "blocked").length
  if (blocked > 0) {
    checks.push({
      name: "runs:blocked",
      status: "warn",
      message: `${blocked} exécution(s) bloquée(s)`,
      remediation: "Inspectez avec `raiton workflow inspect --run <id>` puis reprenez via workflow.run.resume.",
    })
  }
  const timers = await kernel.adapter.timers.findMany({status: "pending"})
  const overdue = timers.filter(timer => Date.parse(timer.dueAt) <= kernel.now()).length
  if (overdue > 0) {
    checks.push({
      name: "timers:due",
      status: "warn",
      message: `${overdue} timer(s) échu(s) non traités`,
      remediation: "Exécutez `raiton workflow doctor --process-timers` ou le scheduler de maintenance.",
    })
  }
  const tasks = await kernel.adapter.tasks.findMany()
  const expired = tasks.filter(task => task.status === "expired").length
  if (expired > 0) {
    checks.push({
      name: "tasks:expired",
      status: "warn",
      message: `${expired} tâche(s) humaine(s) expirée(s)`,
      remediation: "Inspectez les exécutions concernées.",
    })
  }
  const status = checks.some(check => check.status === "fail")
    ? "unhealthy"
    : checks.some(check => check.status === "warn")
      ? "degraded"
      : "healthy"
  return {
    status,
    adapter: kernel.adapter.name,
    adapterVersion: kernel.adapter.version,
    capabilities: kernel.config.capabilities,
    pendingMigrations: migrations,
    checks,
  }
}

export {MemoryWorkflowAdapter, setWorkflowAdapter}
