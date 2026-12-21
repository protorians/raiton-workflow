import {defineCommand, defineQuery, t} from "raiton/contracts"

const ctx = {
  actorId: t.optional(t.string()),
  tenantId: t.optional(t.string()),
  correlationId: t.optional(t.string()),
  requestId: t.optional(t.string()),
}

export const PublishDefinitionCommand = defineCommand({
  name: "workflow.definition.publish",
  version: 1,
  description: "Publier une version immuable d'une définition de workflow.",
  payload: t.object({
    name: t.string(),
    title: t.optional(t.string()),
    version: t.optional(t.number()),
    status: t.optional(t.string()),
    steps: t.array(t.any()),
    policies: t.optional(t.any()),
    metadata: t.optional(t.any()),
    ...ctx,
  }),
})

export const StartWorkflowCommand = defineCommand({
  name: "workflow.run.start",
  version: 1,
  description: "Démarrer une exécution de workflow.",
  payload: t.object({
    workflowName: t.string(),
    input: t.optional(t.any()),
    version: t.optional(t.number()),
    idempotencyKey: t.optional(t.string()),
    ...ctx,
  }),
})

export const SignalWorkflowCommand = defineCommand({
  name: "workflow.run.signal",
  version: 1,
  description: "Envoyer un signal à une exécution.",
  payload: t.object({
    runId: t.string(),
    name: t.string(),
    payload: t.optional(t.any()),
    ...ctx,
  }),
})

export const ResumeWorkflowCommand = defineCommand({
  name: "workflow.run.resume",
  version: 1,
  description: "Reprendre une exécution en attente ou bloquée.",
  payload: t.object({runId: t.string(), ...ctx}),
})

export const CancelWorkflowCommand = defineCommand({
  name: "workflow.run.cancel",
  version: 1,
  description: "Annuler une exécution.",
  payload: t.object({runId: t.string(), reason: t.string(), ...ctx}),
})

export const MigrateWorkflowCommand = defineCommand({
  name: "workflow.run.migrate",
  version: 1,
  description: "Migrer explicitement une exécution vers une version de définition.",
  payload: t.object({runId: t.string(), targetVersion: t.number(), ...ctx}),
})

export const DecideTaskCommand = defineCommand({
  name: "workflow.task.decide",
  version: 1,
  description: "Enregistrer la décision d'une tâche humaine.",
  payload: t.object({
    taskId: t.string(),
    decision: t.string(),
    output: t.optional(t.any()),
    comment: t.optional(t.string()),
    ...ctx,
  }),
})

export const AssignTaskCommand = defineCommand({
  name: "workflow.task.assign",
  version: 1,
  description: "Assigner une tâche humaine.",
  payload: t.object({taskId: t.string(), assignee: t.string(), ...ctx}),
})

export const GetWorkflowRunQuery = defineQuery({
  name: "workflow.run.get",
  version: 1,
  payload: t.object({runId: t.string(), ...ctx}),
})

export const InspectWorkflowRunQuery = defineQuery({
  name: "workflow.run.inspect",
  version: 1,
  payload: t.object({runId: t.string(), ...ctx}),
})

export const ListWorkflowRunsQuery = defineQuery({
  name: "workflow.run.list",
  version: 1,
  payload: t.object({
    workflowName: t.optional(t.string()),
    status: t.optional(t.string()),
    limit: t.optional(t.number()),
    offset: t.optional(t.number()),
    ...ctx,
  }),
})

export const ReplayWorkflowRunQuery = defineQuery({
  name: "workflow.run.replay",
  version: 1,
  payload: t.object({runId: t.string(), ...ctx}),
})

export const ListWorkflowTasksQuery = defineQuery({
  name: "workflow.task.list",
  version: 1,
  payload: t.object({
    runId: t.optional(t.string()),
    status: t.optional(t.string()),
    assignee: t.optional(t.string()),
    role: t.optional(t.string()),
    queue: t.optional(t.string()),
    ...ctx,
  }),
})

export const ListWorkflowTimersQuery = defineQuery({
  name: "workflow.timer.list",
  version: 1,
  payload: t.object({runId: t.optional(t.string()), status: t.optional(t.string()), ...ctx}),
})

export const ListWorkflowDefinitionsQuery = defineQuery({
  name: "workflow.definition.list",
  version: 1,
  payload: t.object(ctx),
})
