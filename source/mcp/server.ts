import "reflect-metadata"
import {Hookable, McpArg, McpServer, McpTool} from "raiton/framework"
import {WorkflowRuntime} from "../kernel.ts"
import type {WorkflowOperationContext} from "../types.ts"

function workflow() {
  return WorkflowRuntime.require()
}

function ctxOf(actorId?: string, tenantId?: string, correlationId?: string): WorkflowOperationContext {
  return {actorId: actorId ?? null, tenantId: tenantId ?? null, correlationId: correlationId ?? null}
}

/**
 * MCP tools of @raiton/workflow. Every tool delegates to the exact same
 * service as the REST and GraphQL surfaces. Scopes and rate limiting are
 * enforced by Raiton before the method runs.
 */
@Hookable()
@McpServer({
  name: "workflow",
  version: "0.1.0-beta.2",
  description: "Durable workflows, sagas, timers and human tasks.",
  path: "/mcp/workflow",
  rateLimitPerMinute: 60,
})
export class WorkflowMcpServer {
  @McpTool({
    name: "workflow.start",
    description: "Démarrer une exécution de workflow avec une définition et une entrée.",
    scopes: ["workflow:start"],
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: false},
  })
  start(
    @McpArg("workflowName", "Nom de la définition") workflowName: string,
    @McpArg("input", "Entrée validée") input?: any,
    @McpArg("version", "Version de définition optionnelle") version?: number,
    @McpArg("idempotencyKey", "Clé d'idempotence") idempotencyKey?: string,
    @McpArg("actorId", "Acteur") actorId?: string,
    @McpArg("tenantId", "Tenant") tenantId?: string,
    @McpArg("correlationId", "Corrélation") correlationId?: string,
  ) {
    return workflow().sagas.start(workflowName, input, ctxOf(actorId, tenantId, correlationId), {
      version: version === undefined || version === null ? undefined : Number(version),
      idempotencyKey: idempotencyKey || undefined,
      correlationId: correlationId || undefined,
    })
  }

  @McpTool({
    name: "workflow.signal",
    description: "Envoyer un signal à une exécution.",
    scopes: ["workflow:signal"],
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: true},
  })
  signal(
    @McpArg("runId", "Identifiant de l'exécution") runId: string,
    @McpArg("name", "Nom du signal") name: string,
    @McpArg("payload", "Charge utile") payload?: any,
    @McpArg("actorId", "Acteur") actorId?: string,
    @McpArg("tenantId", "Tenant") tenantId?: string,
    @McpArg("correlationId", "Corrélation") correlationId?: string,
  ) {
    return workflow().sagas.signal(runId, name, payload, ctxOf(actorId, tenantId, correlationId))
  }

  @McpTool({
    name: "workflow.status",
    description: "Lire l'état, les étapes et la trace d'une exécution.",
    scopes: ["workflow:read"],
    annotations: {readOnlyHint: true, destructiveHint: false, idempotentHint: true},
  })
  status(
    @McpArg("runId", "Identifiant de l'exécution") runId: string,
    @McpArg("actorId", "Acteur") actorId?: string,
    @McpArg("tenantId", "Tenant") tenantId?: string,
    @McpArg("correlationId", "Corrélation") correlationId?: string,
  ) {
    return workflow().sagas.inspect(runId, ctxOf(actorId, tenantId, correlationId))
  }

  @McpTool({
    name: "workflow.tasks",
    description: "Lister les tâches humaines ou enregistrer une décision.",
    scopes: ["workflow:tasks"],
    annotations: {readOnlyHint: false, destructiveHint: false, idempotentHint: true},
  })
  tasks(
    @McpArg("taskId", "Tâche à décider (optionnel)") taskId?: string,
    @McpArg("decision", "Décision à enregistrer") decision?: string,
    @McpArg("output", "Sortie structurée de la décision") output?: any,
    @McpArg("status", "Filtre de statut") status?: string,
    @McpArg("actorId", "Acteur") actorId?: string,
    @McpArg("tenantId", "Tenant") tenantId?: string,
    @McpArg("correlationId", "Corrélation") correlationId?: string,
  ) {
    const ctx = ctxOf(actorId, tenantId, correlationId)
    if (taskId && decision) {
      return workflow().tasks.decide(taskId, {decision, output}, ctx)
    }
    return workflow().tasks.list(status ? {status: status as any} : {}, ctx)
  }
}

export const WORKFLOW_MCP_TOOLS = [
  {name: "workflow.start", scope: "workflow:start"},
  {name: "workflow.signal", scope: "workflow:signal"},
  {name: "workflow.status", scope: "workflow:read"},
  {name: "workflow.tasks", scope: "workflow:tasks"},
] as const
