import WorkflowCommand from "../commands/definitions.ts"

/**
 * Fallback registry used by the standalone `raiton-workflow` binary in packaged
 * builds where the command directory cannot be scanned.
 */
export const WorkflowCommandsRegistry = [WorkflowCommand]
export default WorkflowCommandsRegistry
