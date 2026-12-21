import fs from "node:fs"
import path from "node:path"
import {MANIFEST_FILE, DEFAULT_WORKFLOW_CONFIG, configPath, resolveCapabilities, resolveWorkflowConfig, validateWorkflowSecrets, writeModuleConfig} from "../config.ts"
import {isWorkflowError, WORKFLOW_ERRORS, WorkflowError} from "../errors.ts"
import {MemoryWorkflowAdapter} from "../adapters/memory.ts"
import {createWorkflowKernel, WorkflowKernel, WorkflowRuntime} from "../kernel.ts"
import {workflowHealth} from "../plugin.ts"
import {applyPlan, buildPlan, checkAgainstManifest, type PersistenceManifest} from "../persistence/generator.ts"
import type {WorkflowDefinitionInput, WorkflowModuleConfigInput} from "../types.ts"
import {
  boolean,
  list,
  loadDefinitionInput,
  loadModuleConfig,
  loadResolvedConfig,
  parseInput,
  projectExists,
  writeModuleConfig as writeConfig,
} from "./runtime.ts"

export interface CliResult {
  code: number
  data?: unknown
  message?: string
}

const EXIT = {success: 0, usage: 1, prerequisite: 2, conflict: 3, diagnostic: 4, refused: 5, internal: 10}

function result(code: number, data?: unknown, message?: string): CliResult {
  return {code, data, message}
}

function errorResult(error: unknown): CliResult {
  if (isWorkflowError(error)) {
    const code = error.status === 409 ? EXIT.conflict
      : error.status === 500 ? EXIT.prerequisite
        : error.status === 403 || error.status === 404 || error.status === 422 || error.status === 410 ? EXIT.refused
          : EXIT.refused
    return result(code, {error: true, ...error.toJSON()}, error.message)
  }
  const anyError = error as any
  return result(EXIT.internal, {error: true, code: "WORKFLOW_INTERNAL_ERROR", message: anyError?.message ?? String(error)}, anyError?.message)
}

export class WorkflowCliService {
  private kernels = new Map<string, WorkflowKernel>()

  constructor(private readonly workdir: string) {}

  /** Inject a configured kernel (useful for tests and embedded usage). */
  useKernel(kernel: WorkflowKernel): this {
    this.kernels.set(this.workdir, kernel)
    WorkflowRuntime.use(kernel)
    return this
  }

  private async kernel(options: {fresh?: boolean; validateSecrets?: boolean} = {}): Promise<WorkflowKernel> {
    if (!options.fresh) {
      const cached = this.kernels.get(this.workdir)
      if (cached) return cached
    }
    const config = await loadResolvedConfig(this.workdir)
    const kernel = createWorkflowKernel(config, {
      adapter: new MemoryWorkflowAdapter(),
      validateSecrets: options.validateSecrets ?? false,
    })
    this.kernels.set(this.workdir, kernel)
    WorkflowRuntime.use(kernel)
    return kernel
  }

  async init(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      if (!projectExists(this.workdir)) {
        return result(EXIT.prerequisite, {error: true, code: "NOT_A_PROJECT"}, "package.json introuvable dans le répertoire courant.")
      }
      const existing = configPath(this.workdir)
      if (existing && !boolean(options.force) && !boolean(options.yes)) {
        return result(EXIT.conflict, {
          error: true,
          code: WORKFLOW_ERRORS.IDEMPOTENCY_CONFLICT.code,
          file: path.relative(this.workdir, existing),
        }, "Une configuration existe déjà. Relancez avec --yes ou --force pour la fusionner.")
      }
      const current = await loadModuleConfig(this.workdir)
      const capabilities = resolveCapabilities(
        options.capabilities ? list(options.capabilities)
          : current?.capabilities ? current.capabilities
            : DEFAULT_WORKFLOW_CONFIG.capabilities,
      )
      const orm = options.orm ?? current?.persistence?.orm
      const dialect = options.dialect ?? current?.persistence?.dialect ?? "postgres"
      const config: WorkflowModuleConfigInput = {
        ...(current ?? {}),
        capabilities,
        multiTenant: options.multiTenant !== undefined ? boolean(options.multiTenant) : current?.multiTenant ?? false,
        persistence: {
          ...(current?.persistence ?? {}),
          ...(orm ? {orm} : {}),
          dialect,
          directory: options.directory ?? current?.persistence?.directory ?? "source/database",
          tablePrefix: "workflow_",
          strategy: "row",
          manifest: MANIFEST_FILE,
        },
        ...(options.definitions ? {definitions: await loadDefinitionInput(this.workdir, options.definitions)} : {}),
      }
      const resolved = resolveWorkflowConfig(config)
      writeConfig(this.workdir, config, true)
      const outputs: string[] = ["raiton-workflow.config.json"]
      const cliManifest = path.join(this.workdir, "main.console.ts")
      if (!fs.existsSync(cliManifest) && !boolean(options.dryRun)) {
        fs.writeFileSync(cliManifest, [
          "import {defineCli} from \"raiton/core\"",
          "",
          "export default defineCli({",
          "  packages: [\"@raiton/workflow\"],",
          "})",
          "",
        ].join("\n"), "utf-8")
        outputs.push("main.console.ts")
      } else if (fs.existsSync(cliManifest) && !fs.readFileSync(cliManifest, "utf-8").includes("@raiton/workflow")) {
        outputs.push("main.console.ts (à compléter: packages: [\"@raiton/workflow\"])")
      }
      if (boolean(options.withPersistence)) {
        const planOptions = {
          workdir: this.workdir,
          orm: (orm ?? "generic") as any,
          dialect: dialect as any,
          capabilities: resolved.capabilities,
          artifacts: ["schema", "model", "repository", "migration", "adapter"] as any,
          mode: "create" as const,
        }
        const plan = buildPlan(planOptions)
        const applied = applyPlan(planOptions, plan, boolean(options.dryRun))
        outputs.push(...applied.applied.map(file => file.path), MANIFEST_FILE)
      }
      return result(EXIT.success, {
        config: "raiton-workflow.config.json",
        capabilities: resolved.capabilities,
        orm: orm ?? null,
        dialect,
        files: outputs,
        dryRun: boolean(options.dryRun),
      }, `Initialisation terminée. Capacités actives: ${capabilities.join(", ")}.`)
    } catch (error) {
      return errorResult(error)
    }
  }

  async start(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const workflowName = options.workflowName ?? options.definitionName
      if (!workflowName) {
        return result(EXIT.usage, {error: true, code: "WORKFLOW_NAME_REQUIRED"}, "Indiquez --definition-name <nom> (ou --definition <fichier>).")
      }
      const config = await loadResolvedConfig(this.workdir)
      validateWorkflowSecrets(config)
      const kernel = await this.kernel({validateSecrets: false})
      try {
        await kernel.versioning.getDefinition(String(workflowName))
      } catch (error) {
        if (!isWorkflowError(error) || error.code !== WORKFLOW_ERRORS.DEFINITION_NOT_FOUND.code) throw error
        const definitionValue = options.definition ?? (config as any).definitions ?? null
        const loaded = await loadDefinitionInput(this.workdir, definitionValue)
        const candidates = Array.isArray(loaded) ? loaded : loaded ? [loaded] : []
        const definition = candidates.find((candidate: any) => candidate?.name === workflowName) as WorkflowDefinitionInput | undefined
        if (!definition) {
          return result(EXIT.prerequisite, {
            error: true,
            code: WORKFLOW_ERRORS.DEFINITION_NOT_FOUND.code,
            workflowName,
            remediations: [
              "Publiez la définition via workflow.definition.publish ou l'API REST.",
              "Ou passez --definition <fichier.json>.",
            ],
          }, `Définition "${workflowName}" introuvable.`)
        }
        await kernel.versioning.publish(definition)
      }
      const input = parseInput(options.input)
      const run = await kernel.sagas.start(String(workflowName), input, {
        actorId: options.actorId ?? "cli",
        tenantId: options.tenantId ?? null,
        correlationId: options.correlationId ?? null,
      }, {
        version: options.version !== undefined ? Number(options.version) : undefined,
        idempotencyKey: options.idempotencyKey,
      })
      return result(EXIT.success, {run}, `Exécution ${run.id} démarrée (statut: ${run.status}).`)
    } catch (error) {
      return errorResult(error)
    }
  }

  async inspect(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const runId = options.run ?? options.runId ?? options.id
      if (!runId) {
        return result(EXIT.usage, {error: true, code: "RUN_ID_REQUIRED"}, "Indiquez --run <id>.")
      }
      const kernel = await this.kernel()
      const inspection = await kernel.sagas.inspect(String(runId), {
        tenantId: options.tenantId ?? null,
      })
      return result(EXIT.success, inspection, `Exécution ${inspection.run.id}: ${inspection.run.status}`)
    } catch (error) {
      return errorResult(error)
    }
  }

  async doctor(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const config = await loadResolvedConfig(this.workdir)
      if (options.orm) config.persistence.orm = options.orm
      const kernel = await this.kernel()
      if (boolean(options.processTimers) && kernel.config.capabilities.includes("timers")) {
        await kernel.timers.processDue()
      }
      if (boolean(options.recover) && kernel.config.capabilities.includes("sagas")) {
        await kernel.sagas.recover()
      }
      const health = await workflowHealth(kernel)
      const code = health.status === "healthy" ? EXIT.success : EXIT.diagnostic
      return result(code, health, `Diagnostic @raiton/workflow: ${health.status}.`)
    } catch (error) {
      return errorResult(error)
    }
  }

  async generate(options: Record<string, any> = {}): Promise<CliResult> {
    try {
      const config = await loadResolvedConfig(this.workdir)
      const orm = (options.orm ?? config.persistence.orm ?? "generic") as any
      const dialect = (options.dialect ?? config.persistence.dialect ?? "postgres") as any
      checkAgainstManifest(this.workdir, orm)
      const planOptions = {
        workdir: this.workdir,
        orm,
        dialect,
        capabilities: config.capabilities,
        entities: options.entity ? list(options.entity) : undefined,
        artifacts: options.artifact ? list(options.artifact) as any : undefined,
        tablePrefix: config.persistence.tablePrefix,
        tenantStrategy: config.persistence.strategy,
        mode: (options.patch ? "patch" : "create") as "create" | "patch",
      }
      const plan = buildPlan(planOptions)
      const applied = applyPlan(planOptions, plan, boolean(options.dryRun))
      if (applied.conflicts.length) {
        return result(EXIT.conflict, {conflicts: applied.conflicts, applied: applied.applied}, "Conflits de génération détectés.")
      }
      return result(EXIT.success, {
        orm,
        dialect,
        files: applied.applied.map(file => file.path),
        manifest: MANIFEST_FILE,
        dryRun: boolean(options.dryRun),
      }, `${applied.applied.length} fichier(s) généré(s).`)
    } catch (error) {
      return errorResult(error)
    }
  }
}
