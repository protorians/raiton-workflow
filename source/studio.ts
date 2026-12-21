import {
  AssignTaskCommand,
  CancelWorkflowCommand,
  DecideTaskCommand,
  GetWorkflowRunQuery,
  InspectWorkflowRunQuery,
  ListWorkflowDefinitionsQuery,
  ListWorkflowRunsQuery,
  ListWorkflowTasksQuery,
  ListWorkflowTimersQuery,
  PublishDefinitionCommand,
  ReplayWorkflowRunQuery,
  ResumeWorkflowCommand,
  SignalWorkflowCommand,
  StartWorkflowCommand,
} from "./cqrs/contracts.ts"

/**
 * Studio resources generated from the same CQRS contracts as REST, GraphQL,
 * MCP and CLI. No second admin UI and no second source of truth.
 */
export const WORKFLOW_STUDIO_RESOURCES = [
  {
    id: "workflow-runs",
    label: "Workflow runs",
    capability: "sagas",
    list: ListWorkflowRunsQuery,
    detail: GetWorkflowRunQuery,
    inspect: InspectWorkflowRunQuery,
    actions: [StartWorkflowCommand, SignalWorkflowCommand, ResumeWorkflowCommand, CancelWorkflowCommand],
  },
  {
    id: "workflow-definitions",
    label: "Workflow definitions",
    capability: "versioning",
    list: ListWorkflowDefinitionsQuery,
    actions: [PublishDefinitionCommand],
  },
  {
    id: "workflow-tasks",
    label: "Human tasks",
    capability: "human-tasks",
    list: ListWorkflowTasksQuery,
    actions: [DecideTaskCommand, AssignTaskCommand],
  },
  {
    id: "workflow-timers",
    label: "Durable timers",
    capability: "timers",
    list: ListWorkflowTimersQuery,
    actions: [],
  },
  {
    id: "workflow-traces",
    label: "Workflow traces and replay",
    capability: "traces",
    detail: ReplayWorkflowRunQuery,
    inspect: InspectWorkflowRunQuery,
    actions: [],
  },
] as const
