# Error catalogue

**English** | [Français](./errors.fr.md)

Every public error is a `WorkflowError` with a stable `code`, an HTTP `status`,
a default French message, an actionable `docsUrl` and optional `details`.
Error responses never include secrets or personal data.

| Code | HTTP | Meaning | Remediation |
|---|---|---|---|
| `WORKFLOW_CONFIG_INVALID` | 500 | Invalid configuration or out-of-range value. | Fix the fields listed in `details.issues` in `raiton-workflow.config.json`. |
| `WORKFLOW_CAPABILITY_UNKNOWN` | 500 | Unknown capability name, code or alias. | Use `foundation`, `sagas`, `compensation`, `timers`, `human-tasks`, `versioning` or `traces`. |
| `WORKFLOW_CAPABILITY_DEPENDENCY` | 500 | A capability dependency is missing. | Enable the dependency (for example `sagas`) or remove the capability. |
| `WORKFLOW_CAPABILITY_DISABLED` | 403 | The capability is not active in this installation. | Enable it in configuration or keep it disabled. |
| `WORKFLOW_SECRET_MISSING` | 500 | Required signing or encryption secret is absent. | Set `WORKFLOW_SIGNING_KEY` and `WORKFLOW_ENCRYPTION_KEY`. |
| `WORKFLOW_ADAPTER_MISSING` | 500 | No persistence adapter is configured. | Mount `WorkflowPlugin`, call `setWorkflowAdapter()` or configure `workflow.adapter`. |
| `WORKFLOW_ADAPTER_INCOMPLETE` | 500 | Adapter is missing operations or capabilities. | Implement every operation named in `details.missing`. |
| `WORKFLOW_DEFINITION_INVALID` | 422 | Workflow definition is malformed. | Fix the issues listed in `details.issues`. |
| `WORKFLOW_DEFINITION_NOT_FOUND` | 404 | Definition does not exist. | Publish the definition first or check its name. |
| `WORKFLOW_DEFINITION_CONFLICT` | 409 | An immutable version already exists with different content. | Publish a new version number. |
| `WORKFLOW_VERSION_NOT_FOUND` | 404 | Definition version does not exist. | List versions and choose an existing one. |
| `WORKFLOW_VERSION_INCOMPATIBLE` | 409 | Migration removes step keys required by the run. | Keep existing keys or create a new definition. |
| `WORKFLOW_RUN_NOT_FOUND` | 404 | Run does not exist or belongs to another tenant. | Check the identifier and tenant boundary. |
| `WORKFLOW_RUN_NOT_ACTIVE` | 409 | Run is already terminal. | Inspect it instead of mutating it. |
| `WORKFLOW_RUN_LIMIT` | 429 | Active run quota exceeded. | Wait for completion or raise `quotas.maxActiveRuns`. |
| `WORKFLOW_STEP_NOT_FOUND` | 404 | Step row is missing from the run. | Repair the adapter or restart from the definition. |
| `WORKFLOW_STEP_FAILED` | 422 | Step handler failed. | Inspect the trace, fix the handler and resume. |
| `WORKFLOW_STEP_LIMIT` | 422 | Run exceeded `policies.maxSteps`. | Fix the loop or raise the bound. |
| `WORKFLOW_MAX_DURATION` | 422 | Run exceeded `policies.maxDurationSeconds`. | Investigate the blocking step or raise the bound. |
| `WORKFLOW_HANDLER_MISSING` | 500 | No handler is registered for the step action. | Register it with `kernel.registerHandler(name, fn)`. |
| `WORKFLOW_SIGNAL_NOT_FOUND` | 404 | Signal does not exist. | Check run id and signal name. |
| `WORKFLOW_SIGNAL_REJECTED` | 409 | Signal rejected by the run policy. | Send it when the run waits for it or use `buffer` policy. |
| `WORKFLOW_COMPENSATION_FAILED` | 409 | A compensating action failed. | Run is blocked; fix the handler and call `workflow.run.resume`. |
| `WORKFLOW_TIMER_NOT_FOUND` | 404 | Timer does not exist. | Check timer key or id. |
| `WORKFLOW_TIMER_CONFLICT` | 409 | Timer key already exists with another schedule. | Use a distinct key or cancel the existing timer. |
| `WORKFLOW_TASK_NOT_FOUND` | 404 | Human task does not exist or belongs to another tenant. | Check the identifier and tenant boundary. |
| `WORKFLOW_TASK_ALREADY_DECIDED` | 409 | Task was already decided differently. | Inspect the recorded decision. |
| `WORKFLOW_TASK_EXPIRED` | 410 | Task expired. | Escalate or start a new workflow. |
| `WORKFLOW_TENANT_FORBIDDEN` | 403 | Tenant is absent or foreign in multi-tenant mode. | Resolve the tenant server-side. |
| `WORKFLOW_PERMISSION_DENIED` | 403 | Caller is not allowed to perform the action. | Grant the required scope (`workflow:*`). |
| `WORKFLOW_RATE_LIMITED` | 429 | Too many requests. | Retry after the advertised window. |
| `WORKFLOW_VALIDATION_FAILED` | 422 | Request payload is invalid. | Fix the fields listed in `details.issues`. |
| `WORKFLOW_IDEMPOTENCY_CONFLICT` | 409 | Operation conflicts with existing state or key. | Use a new key or inspect the existing record. |
| `WORKFLOW_QUEUE_UNAVAILABLE` | 503 | Required queue is unavailable. | Restore the Raiton queue runtime and retry. |
| `WORKFLOW_NOT_IMPLEMENTED` | 501 | Operation is not implemented. | Check the current capability matrix. |
