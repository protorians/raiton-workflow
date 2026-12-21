import fs from "node:fs"
import path from "node:path"
import {pathToFileURL} from "node:url"
import {
  CAPABILITIES,
  CAPABILITY_CODES,
  CAPABILITY_DEFINITIONS,
  type CapabilityCode,
  type CapabilityId,
  type CapabilityInput,
  type WorkflowModuleConfig,
  type WorkflowModuleConfigInput,
} from "./types.ts"
import {WORKFLOW_ERRORS, WorkflowError} from "./errors.ts"

const DEPENDENCIES: Record<CapabilityId, CapabilityId[]> = Object.fromEntries(
  CAPABILITY_DEFINITIONS.map(definition => [definition.id, [...definition.requires]]),
) as Record<CapabilityId, CapabilityId[]>

const CAPABILITY_ALIASES: Record<string, CapabilityId> = Object.fromEntries(
  CAPABILITY_DEFINITIONS.flatMap(definition => [
    [definition.id, definition.id],
    ...definition.aliases.map(alias => [alias, definition.id]),
  ]),
) as Record<string, CapabilityId>

const CAPABILITY_BY_CODE: Record<string, CapabilityId> = Object.fromEntries(
  CAPABILITY_DEFINITIONS.map(definition => [definition.code, definition.id]),
) as Record<string, CapabilityId>

export const MODULE_CONFIG_STEMS = ["raiton-workflow.config.json", "raiton-workflow.config.mjs", "raiton-workflow.config.js"]
export const MANIFEST_FILE = "raiton-workflow.persistence.json"

export const DEFAULT_WORKFLOW_CONFIG: WorkflowModuleConfig = {
  capabilities: ["foundation", "sagas"],
  multiTenant: false,
  policies: {
    failure: "compensate",
    maxDurationSeconds: 60 * 60 * 24,
    maxSteps: 1000,
    retry: {maxAttempts: 3, backoffMs: 100},
    signalPolicy: "buffer",
    timerQueue: "workflow-timers",
    taskQueue: "workflow-human-tasks",
  },
  signals: {defaultPolicy: "buffer", bufferTtlSeconds: 60 * 60 * 24},
  tasks: {defaultDueSeconds: 60 * 60 * 24 * 3, maxEscalations: 5},
  timers: {pollIntervalSeconds: 15, maxAttempts: 5},
  persistence: {
    orm: undefined,
    dialect: "postgres",
    directory: "source/database",
    tablePrefix: "workflow_",
    strategy: "row",
    manifest: MANIFEST_FILE,
  },
  secrets: {
    signingKeyEnv: "WORKFLOW_SIGNING_KEY",
    encryptionKeyEnv: "WORKFLOW_ENCRYPTION_KEY",
  },
  observability: {logLevel: "info", metrics: false, traces: false},
  quotas: {maxActiveRuns: 10000, maxActiveRunsPerTenant: null},
}

function mergeDefined<T extends Record<string, any>>(base: T, patch?: Partial<T>): T {
  if (!patch) return {...base}
  const result: any = {...base}
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue
    if (value && typeof value === "object" && !Array.isArray(value)
      && base[key] && typeof base[key] === "object" && !Array.isArray(base[key])) {
      result[key] = mergeDefined(base[key], value as any)
    } else {
      result[key] = value
    }
  }
  return result
}

/** Normalize a capability spelling (canonical name, legacy code or alias). */
export function normalizeCapability(value: CapabilityInput): CapabilityId {
  const raw = String(value).trim().toLowerCase().replace(/[\s_]+/g, "-")
  const canonical = CAPABILITY_ALIASES[raw]
  if (canonical) return canonical
  const padded = /^[0-9]$/.test(raw) ? raw.padStart(3, "0") : raw
  const legacy = CAPABILITY_BY_CODE[padded as CapabilityCode]
  if (legacy) return legacy
  throw new WorkflowError(WORKFLOW_ERRORS.CAPABILITY_UNKNOWN, {
    capability: value,
    available: CAPABILITIES,
    hint: `Utilisez un nom canonique: ${CAPABILITIES.join(", ")}.`,
  })
}

export function capabilityCode(capability: CapabilityInput): CapabilityCode {
  return CAPABILITY_DEFINITIONS.find(definition => definition.id === normalizeCapability(capability))!.code
}

/**
 * Resolve a capability list to canonical names in declaration order.
 * `foundation` is always included; missing dependencies are a configuration
 * error, never silently inferred.
 */
export function resolveCapabilities(input?: CapabilityInput[] | string): CapabilityId[] {
  const values = Array.isArray(input)
    ? input
    : typeof input === "string"
      ? input.split(",")
      : []
  const selected = new Set<CapabilityId>(["foundation"])
  for (const value of values) {
    if (value === undefined || value === null || String(value).trim() === "") continue
    selected.add(normalizeCapability(value))
  }
  for (const capability of selected) {
    for (const dependency of DEPENDENCIES[capability]) {
      if (!selected.has(dependency)) {
        throw new WorkflowError(WORKFLOW_ERRORS.CAPABILITY_DEPENDENCY, {
          capability,
          dependency,
          hint: `Activez "${dependency}" ou retirez "${capability}".`,
        })
      }
    }
  }
  return CAPABILITIES.filter(capability => selected.has(capability))
}

function validatePolicyValues(config: WorkflowModuleConfig): void {
  const issues: Array<{field: string; message: string}> = []
  if (!Number.isFinite(config.policies.maxDurationSeconds) || config.policies.maxDurationSeconds <= 0) {
    issues.push({field: "policies.maxDurationSeconds", message: "Doit être un nombre positif."})
  }
  if (!Number.isInteger(config.policies.maxSteps) || config.policies.maxSteps < 1 || config.policies.maxSteps > 100_000) {
    issues.push({field: "policies.maxSteps", message: "Doit être un entier entre 1 et 100000."})
  }
  if (!Number.isInteger(config.policies.retry.maxAttempts) || config.policies.retry.maxAttempts < 1 || config.policies.retry.maxAttempts > 20) {
    issues.push({field: "policies.retry.maxAttempts", message: "Doit être un entier entre 1 et 20."})
  }
  if (!Number.isFinite(config.policies.retry.backoffMs) || config.policies.retry.backoffMs < 0) {
    issues.push({field: "policies.retry.backoffMs", message: "Doit être un nombre positif ou nul."})
  }
  if (!["compensate", "fail", "block"].includes(config.policies.failure)) {
    issues.push({field: "policies.failure", message: "Valeur attendue: compensate, fail ou block."})
  }
  if (!["buffer", "reject"].includes(config.policies.signalPolicy)) {
    issues.push({field: "policies.signalPolicy", message: "Valeur attendue: buffer ou reject."})
  }
  if (!["postgres", "mysql", "sqlite"].includes(config.persistence.dialect)) {
    issues.push({field: "persistence.dialect", message: "Valeur attendue: postgres, mysql ou sqlite."})
  }
  if (!["row", "schema", "database"].includes(config.persistence.strategy)) {
    issues.push({field: "persistence.strategy", message: "Valeur attendue: row, schema ou database."})
  }
  if (!Number.isFinite(config.timers.pollIntervalSeconds) || config.timers.pollIntervalSeconds <= 0) {
    issues.push({field: "timers.pollIntervalSeconds", message: "Doit être un nombre positif."})
  }
  if (!Number.isInteger(config.quotas.maxActiveRuns) || config.quotas.maxActiveRuns < 1) {
    issues.push({field: "quotas.maxActiveRuns", message: "Doit être un entier positif."})
  }
  if (config.quotas.maxActiveRunsPerTenant !== null
    && (!Number.isInteger(config.quotas.maxActiveRunsPerTenant) || config.quotas.maxActiveRunsPerTenant < 1)) {
    issues.push({field: "quotas.maxActiveRunsPerTenant", message: "Doit être un entier positif ou null."})
  }
  if (issues.length) {
    throw new WorkflowError(WORKFLOW_ERRORS.CONFIG_INVALID, {
      issues,
      hint: "Corrigez les champs signalés dans raiton-workflow.config.json.",
    })
  }
}

export function resolveWorkflowConfig(input: WorkflowModuleConfigInput = {}): WorkflowModuleConfig {
  const rawCapabilities = input.capabilities ?? DEFAULT_WORKFLOW_CONFIG.capabilities
  const capabilities = resolveCapabilities(rawCapabilities as CapabilityInput[] | string)
  const config: WorkflowModuleConfig = {
    capabilities,
    multiTenant: input.multiTenant ?? DEFAULT_WORKFLOW_CONFIG.multiTenant,
    policies: mergeDefined({
      ...DEFAULT_WORKFLOW_CONFIG.policies,
      signalPolicy: input.signals?.defaultPolicy ?? DEFAULT_WORKFLOW_CONFIG.policies.signalPolicy,
    }, input.policies),
    signals: mergeDefined(DEFAULT_WORKFLOW_CONFIG.signals, input.signals),
    tasks: mergeDefined(DEFAULT_WORKFLOW_CONFIG.tasks, input.tasks),
    timers: mergeDefined(DEFAULT_WORKFLOW_CONFIG.timers, input.timers),
    persistence: mergeDefined(DEFAULT_WORKFLOW_CONFIG.persistence, input.persistence),
    secrets: mergeDefined(DEFAULT_WORKFLOW_CONFIG.secrets, input.secrets),
    observability: mergeDefined(DEFAULT_WORKFLOW_CONFIG.observability, input.observability),
    quotas: mergeDefined(DEFAULT_WORKFLOW_CONFIG.quotas, input.quotas),
  }
  validatePolicyValues(config)
  return config
}

export function validateWorkflowSecrets(config: WorkflowModuleConfig, env: NodeJS.ProcessEnv = process.env): void {
  const missing: Array<{name: string; description: string}> = []
  if (!env[config.secrets.signingKeyEnv]) {
    missing.push({name: config.secrets.signingKeyEnv, description: "Clé de signature des traces et preuves."})
  }
  if (!env[config.secrets.encryptionKeyEnv]) {
    missing.push({name: config.secrets.encryptionKeyEnv, description: "Clé de chiffrement des charges sensibles."})
  }
  if (missing.length) {
    throw new WorkflowError(WORKFLOW_ERRORS.SECRET_MISSING, {
      missing: missing.map(entry => entry.name),
      issues: missing,
      hint: `Définissez ${missing.map(entry => entry.name).join(" et ")} dans l'environnement.`,
    })
  }
}

export function validateCapabilityComposition(config: WorkflowModuleConfig): void {
  const has = (capability: CapabilityId) => config.capabilities.includes(capability)
  if (has("compensation") && !has("sagas")) {
    throw new WorkflowError(WORKFLOW_ERRORS.CAPABILITY_DEPENDENCY, {capability: "compensation", dependency: "sagas"})
  }
  if (has("timers") && !has("sagas")) {
    throw new WorkflowError(WORKFLOW_ERRORS.CAPABILITY_DEPENDENCY, {capability: "timers", dependency: "sagas"})
  }
  if (has("human-tasks") && !has("sagas")) {
    throw new WorkflowError(WORKFLOW_ERRORS.CAPABILITY_DEPENDENCY, {capability: "human-tasks", dependency: "sagas"})
  }
}

export function capabilityDefinition(capability: CapabilityInput) {
  return CAPABILITY_DEFINITIONS.find(definition => definition.id === normalizeCapability(capability))!
}

export function configPath(workdir: string): string | null {
  for (const stem of MODULE_CONFIG_STEMS) {
    const target = path.join(workdir, stem)
    if (fs.existsSync(target)) return target
  }
  return null
}

export async function loadModuleConfig(workdir: string): Promise<WorkflowModuleConfigInput | null> {
  const file = configPath(workdir)
  if (!file) return null
  if (file.endsWith(".json")) {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as WorkflowModuleConfigInput
  }
  const module = await import(pathToFileURL(file).href)
  const value = module?.default ?? module
  return value && typeof value === "object" ? value as WorkflowModuleConfigInput : null
}

export function writeModuleConfig(workdir: string, config: WorkflowModuleConfigInput, force = false): string {
  const existing = configPath(workdir)
  if (existing && !force) {
    throw new WorkflowError(WORKFLOW_ERRORS.IDEMPOTENCY_CONFLICT, {
      file: path.relative(workdir, existing),
      hint: "Utilisez --force ou --yes pour fusionner la configuration existante.",
    })
  }
  const target = path.join(workdir, "raiton-workflow.config.json")
  fs.writeFileSync(target, JSON.stringify(config, null, 2) + "\n", "utf-8")
  return target
}
