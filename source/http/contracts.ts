import {t} from "raiton/contracts"

const ctx = {
  actorId: t.optional(t.string()),
  tenantId: t.optional(t.string()),
  correlationId: t.optional(t.string()),
}

export const PublishDefinitionBody = t.object({
  name: t.string().min(1),
  title: t.optional(t.string()),
  version: t.optional(t.number()),
  status: t.optional(t.string()),
  steps: t.array(t.any()),
  policies: t.optional(t.any()),
  metadata: t.optional(t.any()),
})

export const StartWorkflowBody = t.object({
  workflowName: t.string().min(1),
  input: t.optional(t.any()),
  version: t.optional(t.number()),
  idempotencyKey: t.optional(t.string()),
  correlationId: t.optional(t.string()),
})

export const SignalBody = t.object({
  name: t.string().min(1),
  payload: t.optional(t.any()),
  correlationId: t.optional(t.string()),
})

export const CancelBody = t.object({
  reason: t.string().min(1),
})

export const MigrateBody = t.object({
  targetVersion: t.number(),
})

export const DecisionBody = t.object({
  decision: t.string().min(1),
  output: t.optional(t.any()),
  comment: t.optional(t.string()),
})

export const AssignTaskBody = t.object({
  assignee: t.string().min(1),
})

export const ListQuery = t.object({
  workflowName: t.optional(t.string()),
  status: t.optional(t.string()),
  limit: t.optional(t.number()),
  offset: t.optional(t.number()),
})

export const View = t.any()
export const RequestContextSchema = t.object(ctx)
