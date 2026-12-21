/**
 * Stable public error catalogue.
 *
 * Codes are stable across releases and safe to expose to API clients. HTTP
 * statuses are aligned with the Raiton error catalogue.
 */
export interface WorkflowErrorDefinition {
  code: string
  status: number
  message: string
  docsUrl?: string
}

const DOCS = "https://github.com/protorians/raiton-workflow/blob/main/docs/errors.md"

function define(code: string, status: number, message: string): WorkflowErrorDefinition {
  return {code, status, message, docsUrl: `${DOCS}#${code.toLowerCase()}`}
}

export const WORKFLOW_ERRORS = {
  CONFIG_INVALID: define("WORKFLOW_CONFIG_INVALID", 500, "La configuration de workflow est invalide."),
  CAPABILITY_UNKNOWN: define("WORKFLOW_CAPABILITY_UNKNOWN", 500, "La capacité demandée est inconnue."),
  CAPABILITY_DEPENDENCY: define("WORKFLOW_CAPABILITY_DEPENDENCY", 500, "Une dépendance de capacité est manquante."),
  CAPABILITY_DISABLED: define("WORKFLOW_CAPABILITY_DISABLED", 403, "Cette capacité de workflow est désactivée."),
  SECRET_MISSING: define("WORKFLOW_SECRET_MISSING", 500, "Un secret requis est absent de l'environnement."),
  ADAPTER_MISSING: define("WORKFLOW_ADAPTER_MISSING", 500, "Aucun adaptateur de persistance n'est configuré."),
  ADAPTER_INCOMPLETE: define("WORKFLOW_ADAPTER_INCOMPLETE", 500, "L'adaptateur de persistance est incomplet."),
  DEFINITION_INVALID: define("WORKFLOW_DEFINITION_INVALID", 422, "La définition de workflow est invalide."),
  DEFINITION_NOT_FOUND: define("WORKFLOW_DEFINITION_NOT_FOUND", 404, "Définition de workflow introuvable."),
  DEFINITION_CONFLICT: define("WORKFLOW_DEFINITION_CONFLICT", 409, "Cette version de définition existe déjà."),
  VERSION_NOT_FOUND: define("WORKFLOW_VERSION_NOT_FOUND", 404, "Version de définition introuvable."),
  VERSION_INCOMPATIBLE: define("WORKFLOW_VERSION_INCOMPATIBLE", 409, "La migration vers cette version est incompatible."),
  RUN_NOT_FOUND: define("WORKFLOW_RUN_NOT_FOUND", 404, "Exécution de workflow introuvable."),
  RUN_NOT_ACTIVE: define("WORKFLOW_RUN_NOT_ACTIVE", 409, "Cette exécution n'est plus active."),
  RUN_LIMIT: define("WORKFLOW_RUN_LIMIT", 429, "Le quota d'exécutions actives est atteint."),
  STEP_NOT_FOUND: define("WORKFLOW_STEP_NOT_FOUND", 404, "Étape de workflow introuvable."),
  STEP_FAILED: define("WORKFLOW_STEP_FAILED", 422, "L'étape de workflow a échoué."),
  STEP_LIMIT: define("WORKFLOW_STEP_LIMIT", 422, "Le nombre maximal d'étapes est dépassé."),
  MAX_DURATION: define("WORKFLOW_MAX_DURATION", 422, "La durée maximale de l'exécution est dépassée."),
  HANDLER_MISSING: define("WORKFLOW_HANDLER_MISSING", 500, "Aucun handler n'est enregistré pour cette étape."),
  SIGNAL_NOT_FOUND: define("WORKFLOW_SIGNAL_NOT_FOUND", 404, "Signal de workflow introuvable."),
  SIGNAL_REJECTED: define("WORKFLOW_SIGNAL_REJECTED", 409, "Le signal a été rejeté par la politique de l'exécution."),
  COMPENSATION_FAILED: define("WORKFLOW_COMPENSATION_FAILED", 409, "Une action compensatoire a échoué."),
  TIMER_NOT_FOUND: define("WORKFLOW_TIMER_NOT_FOUND", 404, "Timer de workflow introuvable."),
  TIMER_CONFLICT: define("WORKFLOW_TIMER_CONFLICT", 409, "Un timer existe déjà pour cette clé."),
  TASK_NOT_FOUND: define("WORKFLOW_TASK_NOT_FOUND", 404, "Tâche humaine introuvable."),
  TASK_ALREADY_DECIDED: define("WORKFLOW_TASK_ALREADY_DECIDED", 409, "Cette tâche humaine a déjà été décidée."),
  TASK_EXPIRED: define("WORKFLOW_TASK_EXPIRED", 410, "Cette tâche humaine a expiré."),
  TENANT_FORBIDDEN: define("WORKFLOW_TENANT_FORBIDDEN", 403, "Accès refusé."),
  PERMISSION_DENIED: define("WORKFLOW_PERMISSION_DENIED", 403, "Permission refusée."),
  RATE_LIMITED: define("WORKFLOW_RATE_LIMITED", 429, "Trop de requêtes."),
  VALIDATION_FAILED: define("WORKFLOW_VALIDATION_FAILED", 422, "La requête est invalide."),
  IDEMPOTENCY_CONFLICT: define("WORKFLOW_IDEMPOTENCY_CONFLICT", 409, "Cette opération a déjà été traitée avec un autre contenu."),
  QUEUE_UNAVAILABLE: define("WORKFLOW_QUEUE_UNAVAILABLE", 503, "La file de traitement est indisponible."),
  NOT_IMPLEMENTED: define("WORKFLOW_NOT_IMPLEMENTED", 501, "Cette opération n'est pas encore implémentée."),
} as const

export type WorkflowErrorCode = (typeof WORKFLOW_ERRORS)[keyof typeof WORKFLOW_ERRORS]["code"]

export class WorkflowError extends Error {
  public readonly code: string
  public readonly status: number
  public readonly details?: Record<string, unknown>
  public readonly docsUrl: string

  constructor(
    definition: WorkflowErrorDefinition | string,
    details?: Record<string, unknown>,
    message?: string,
  ) {
    const resolved = typeof definition === "string"
      ? Object.values(WORKFLOW_ERRORS).find(error => error.code === definition) ?? WORKFLOW_ERRORS.NOT_IMPLEMENTED
      : definition
    super(message ?? resolved.message)
    this.name = "WorkflowError"
    this.code = resolved.code
    this.status = resolved.status
    this.details = details
    this.docsUrl = resolved.docsUrl ?? DOCS
  }

  toJSON(): Record<string, unknown> {
    return {
      error: true,
      code: this.code,
      status: this.status,
      message: this.message,
      ...(this.details ? {details: this.details} : {}),
      docsUrl: this.docsUrl,
    }
  }
}

export function isWorkflowError(error: unknown): error is WorkflowError {
  return error instanceof WorkflowError
    || Boolean(error && typeof error === "object" && (error as any).name === "WorkflowError" && typeof (error as any).code === "string")
}

export function workflowErrorFor(code: string): WorkflowErrorDefinition {
  return Object.values(WORKFLOW_ERRORS).find(error => error.code === code) ?? WORKFLOW_ERRORS.NOT_IMPLEMENTED
}
