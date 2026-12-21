# Catalogue d'erreurs

[English](./errors.md) | **Français**

Toute erreur publique est une `WorkflowError` portant un `code` stable, un
`status` HTTP, un message français par défaut, une `docsUrl` actionnable et des
`details` optionnels. Les réponses d'erreur ne contiennent jamais de secret ni
de donnée personnelle.

| Code | HTTP | Signification | Remédiation |
|---|---|---|---|
| `WORKFLOW_CONFIG_INVALID` | 500 | Configuration invalide ou valeur hors bornes. | Corrigez les champs listés dans `details.issues` de `raiton-workflow.config.json`. |
| `WORKFLOW_CAPABILITY_UNKNOWN` | 500 | Nom, code ou alias de capacité inconnu. | Utilisez `foundation`, `sagas`, `compensation`, `timers`, `human-tasks`, `versioning` ou `traces`. |
| `WORKFLOW_CAPABILITY_DEPENDENCY` | 500 | Une dépendance de capacité est manquante. | Activez la dépendance (par exemple `sagas`) ou retirez la capacité. |
| `WORKFLOW_CAPABILITY_DISABLED` | 403 | La capacité n'est pas active dans cette installation. | Activez-la en configuration ou laissez-la désactivée. |
| `WORKFLOW_SECRET_MISSING` | 500 | Le secret de signature ou de chiffrement est absent. | Définissez `WORKFLOW_SIGNING_KEY` et `WORKFLOW_ENCRYPTION_KEY`. |
| `WORKFLOW_ADAPTER_MISSING` | 500 | Aucun adaptateur de persistance n'est configuré. | Montez `WorkflowPlugin`, appelez `setWorkflowAdapter()` ou configurez `workflow.adapter`. |
| `WORKFLOW_ADAPTER_INCOMPLETE` | 500 | L'adaptateur ne fournit pas toutes les opérations ou capacités. | Implémentez chaque opération nommée dans `details.missing`. |
| `WORKFLOW_DEFINITION_INVALID` | 422 | La définition de workflow est malformée. | Corrigez les problèmes listés dans `details.issues`. |
| `WORKFLOW_DEFINITION_NOT_FOUND` | 404 | La définition n'existe pas. | Publiez d'abord la définition ou vérifiez son nom. |
| `WORKFLOW_DEFINITION_CONFLICT` | 409 | Une version immuable existe déjà avec un autre contenu. | Publiez un nouveau numéro de version. |
| `WORKFLOW_VERSION_NOT_FOUND` | 404 | La version de définition n'existe pas. | Listez les versions et choisissez-en une existante. |
| `WORKFLOW_VERSION_INCOMPATIBLE` | 409 | La migration retire des clés d'étapes requises par l'exécution. | Conservez les clés existantes ou créez une nouvelle définition. |
| `WORKFLOW_RUN_NOT_FOUND` | 404 | L'exécution n'existe pas ou appartient à un autre tenant. | Vérifiez l'identifiant et la frontière de tenant. |
| `WORKFLOW_RUN_NOT_ACTIVE` | 409 | L'exécution est déjà terminale. | Inspectez-la au lieu de la modifier. |
| `WORKFLOW_RUN_LIMIT` | 429 | Le quota d'exécutions actives est dépassé. | Attendez la fin des exécutions ou augmentez `quotas.maxActiveRuns`. |
| `WORKFLOW_STEP_NOT_FOUND` | 404 | L'étape est absente de l'exécution. | Réparez l'adaptateur ou redémarrez depuis la définition. |
| `WORKFLOW_STEP_FAILED` | 422 | Le handler d'étape a échoué. | Inspectez la trace, corrigez le handler puis reprenez. |
| `WORKFLOW_STEP_LIMIT` | 422 | L'exécution dépasse `policies.maxSteps`. | Corrigez la boucle ou augmentez la borne. |
| `WORKFLOW_MAX_DURATION` | 422 | L'exécution dépasse `policies.maxDurationSeconds`. | Identifiez l'étape bloquante ou augmentez la borne. |
| `WORKFLOW_HANDLER_MISSING` | 500 | Aucun handler n'est enregistré pour l'action de l'étape. | Enregistrez-le avec `kernel.registerHandler(name, fn)`. |
| `WORKFLOW_SIGNAL_NOT_FOUND` | 404 | Le signal n'existe pas. | Vérifiez l'identifiant d'exécution et le nom du signal. |
| `WORKFLOW_SIGNAL_REJECTED` | 409 | Signal rejeté par la politique de l'exécution. | Envoyez-le lorsque l'exécution l'attend ou passez en politique `buffer`. |
| `WORKFLOW_COMPENSATION_FAILED` | 409 | Une action compensatoire a échoué. | L'exécution est bloquée : corrigez le handler puis appelez `workflow.run.resume`. |
| `WORKFLOW_TIMER_NOT_FOUND` | 404 | Le timer n'existe pas. | Vérifiez la clé ou l'identifiant du timer. |
| `WORKFLOW_TIMER_CONFLICT` | 409 | La clé de timer existe déjà avec une autre planification. | Utilisez une clé distincte ou annulez le timer existant. |
| `WORKFLOW_TASK_NOT_FOUND` | 404 | La tâche humaine n'existe pas ou appartient à un autre tenant. | Vérifiez l'identifiant et la frontière de tenant. |
| `WORKFLOW_TASK_ALREADY_DECIDED` | 409 | La tâche a déjà été décidée différemment. | Inspectez la décision enregistrée. |
| `WORKFLOW_TASK_EXPIRED` | 410 | La tâche a expiré. | Escaladez ou démarrez un nouveau workflow. |
| `WORKFLOW_TENANT_FORBIDDEN` | 403 | Tenant absent ou étranger en mode multi-tenant. | Résolvez le tenant côté serveur. |
| `WORKFLOW_PERMISSION_DENIED` | 403 | L'appelant n'est pas autorisé à effectuer l'action. | Accordez le scope requis (`workflow:*`). |
| `WORKFLOW_RATE_LIMITED` | 429 | Trop de requêtes. | Réessayez après la fenêtre annoncée. |
| `WORKFLOW_VALIDATION_FAILED` | 422 | La requête est invalide. | Corrigez les champs listés dans `details.issues`. |
| `WORKFLOW_IDEMPOTENCY_CONFLICT` | 409 | L'opération entre en conflit avec l'état ou la clé existante. | Utilisez une nouvelle clé ou inspectez l'enregistrement existant. |
| `WORKFLOW_QUEUE_UNAVAILABLE` | 503 | La file requise est indisponible. | Rétablissez le runtime de files Raiton puis réessayez. |
| `WORKFLOW_NOT_IMPLEMENTED` | 501 | L'opération n'est pas implémentée. | Vérifiez la matrice de capacités actuelle. |
