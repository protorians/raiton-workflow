# @raiton/workflow — Workflows durables

[English](./README.md) | **Français**

> Sagas, compensation, timers, tâches humaines, versioning et traces.

**Famille** : Application Services & DX  
**Framework cible** : Raiton `6.22.0-beta.48`

## Rôle

`@raiton/workflow` fournit des workflows durables pour le framework Raiton :
sagas avec compensation par étape, timers durables avec horloge injectable,
tâches humaines avec décision, expiration et escalade, versioning immuable des
définitions avec migration explicite, signaux et traces rejouables.

Il complète les queues, events, scheduler et CQRS de Raiton pour les processus
longs et critiques comme les DSR, l'onboarding, les commandes et les agents
avec approbation. Le noyau est ORM-agnostique : toute persistance passe par un
contrat `WorkflowAdapter` explicite.

## Démarrage rapide

```ts
import {
  createWorkflowKernel,
  MemoryWorkflowAdapter,
} from "@raiton/workflow"

const kernel = createWorkflowKernel({
  capabilities: [
    "foundation", "sagas", "compensation", "timers",
    "human-tasks", "versioning", "traces",
  ],
}, {
  adapter: new MemoryWorkflowAdapter(),
  validateSecrets: false, // définissez WORKFLOW_SIGNING_KEY / WORKFLOW_ENCRYPTION_KEY en production
})

kernel.registerHandler("reserve", async ({ input }) => ({ id: "reservation-1", input }))
kernel.registerHandler("release", async ({ context }) => ({ released: true, context }))
kernel.registerHandler("charge", async () => {
  throw new Error("payment provider unavailable")
})

await kernel.versioning.publish({
  name: "order",
  steps: [
    { key: "reserve", action: "reserve", compensation: { action: "release" } },
    { key: "charge", action: "charge", compensation: { action: "refund" } },
  ],
  policies: { failure: "compensate" },
})

const run = await kernel.sagas.start("order", { orderId: "o-1" }, {
  actorId: "user-1",
  correlationId: "req-1",
})

console.log(run.status) // "compensated" — reserve a été compensée en ordre inverse
```

Dans une application Raiton, montez le Bolt via l'Artifact Bridge
(`package.json#raiton.artifacts` pointe vers `source/artifacts.ts`) ; ne montez
pas routes, jobs ou outils MCP à la main. Configurez-le dans
`raiton.config.*` / `raiton-workflow.config.json` :

```json
{
  "capabilities": ["foundation", "sagas", "compensation", "timers", "human-tasks", "versioning", "traces"],
  "persistence": {
    "orm": "drizzle",
    "dialect": "postgres",
    "directory": "source/database",
    "tablePrefix": "workflow_",
    "strategy": "row",
    "manifest": "raiton-workflow.persistence.json"
  },
  "policies": {
    "failure": "compensate",
    "maxDurationSeconds": 86400,
    "maxSteps": 1000,
    "retry": { "maxAttempts": 3, "backoffMs": 100 },
    "signalPolicy": "buffer"
  }
}
```

Secrets requis lorsque le module est activé (fail-closed) :
`WORKFLOW_SIGNING_KEY` et `WORKFLOW_ENCRYPTION_KEY`.

## Capacités

| Capacité | Description | Requiert | Surfaces |
|---|---|---|---|
| `foundation` | Noyau, configuration, contrat d'adaptateur, plugin, diagnostic, CLI. | — | REST, CLI |
| `sagas` | Définitions d'étapes, transitions, états, signaux, retries et reprise après crash. | foundation | REST, GraphQL, MCP, CLI |
| `compensation` | Actions compensatoires par étape, ordre inverse, idempotence et blocage explicite. | sagas | REST, MCP |
| `timers` | Échéances, rappels, délais durables et reprise avec horloge injectable. | sagas | REST, CLI |
| `human-tasks` | Tâches, assignation, formulaire contractuel, décision, expiration et escalade. | sagas | REST, MCP, Studio |
| `versioning` | Versions immuables des définitions, compatibilité et migration explicite. | sagas | REST, CLI |
| `traces` | Timeline, étapes, erreurs, compensations, preuve d'audit et replay. | sagas | REST, Studio |

Chaque capacité est activable indépendamment. Une capacité désactivée refuse les
opérations avec `WORKFLOW_CAPABILITY_DISABLED` et n'écrit aucun enregistrement.
Les définitions de capacité déclarent leurs routes, commandes, outils MCP et
événements (`CAPABILITY_DEFINITIONS`).

## Surfaces

- **CQRS** : un contrat commande/requête par action dans
  `source/cqrs/contracts.ts` et un handler par contrat dans
  `source/cqrs/handlers.ts`.
- **REST** : `/workflows/*` protégé par `@Authenticate("jwt")` et `@Scopes`
  (`workflow:start`, `workflow:read`, `workflow:signal`, `workflow:tasks`,
  `workflow:write`) plus `/workflows/health` public.
- **GraphQL** : `WorkflowGraphQLResolver` optionnel déléguant aux mêmes services
  et gardes.
- **MCP** : serveur `workflow` exposant `workflow.start` (`workflow:start`),
  `workflow.signal` (`workflow:signal`), `workflow.status` (`workflow:read`) et
  `workflow.tasks` (`workflow:tasks`) avec limitation de débit.
- **CLI** : `raiton workflow init`, `start`, `inspect`, `doctor`, `generate` via
  `RaitonCommand`/`defineCli` et binaire autonome `raiton-workflow`. Sortie
  lisible et JSON, codes de sortie stables et confirmation pour l'écrasement de
  configuration.
- **Studio** : `WORKFLOW_STUDIO_RESOURCES` générées depuis les mêmes contrats
  CQRS (exécutions, définitions, tâches, timers, traces) sans seconde UI admin.

## Implémentation livrée

| Domaine | Fichiers |
|---|---|
| Types de domaine & capacités | `source/types.ts` |
| Configuration, validation, résolution des capacités | `source/config.ts` |
| Catalogue d'erreurs stable | `source/errors.ts`, `docs/errors.md`, `docs/errors.fr.md` |
| Contrat d'adaptateur, adaptateurs mémoire & fichier JSON | `source/adapters/` |
| Noyau, runtime, registre de handlers, traces/audit/événements | `source/kernel.ts` |
| Moteur de sagas, retries, signaux, compensation, reprise | `source/services/sagas.ts` |
| Timers, tâches humaines, versioning, traces/replay | `source/services/` |
| Événements de cycle de vie typés (`defineEvent`) | `source/events.ts` |
| Plugin Raiton, santé & diagnostic | `source/plugin.ts` |
| Baril Artifact Bridge | `source/artifacts.ts` |
| Contrats/handlers CQRS | `source/cqrs/` |
| REST, GraphQL, MCP, Studio | `source/controllers/`, `source/graphql/`, `source/mcp/`, `source/studio.ts` |
| Processeurs de queue & scheduler | `source/jobs.ts` |
| Contrats HTTP schema-first | `source/http/contracts.ts` |
| Modèle & générateur ORM-agnostiques | `source/persistence/` |
| Service CLI, commandes, binaire | `source/cli/`, `source/commands/`, `source/bin/` |

### Compensation et reprise après crash

- Les étapes s'exécutent dans l'ordre de déclaration et chaque transition est
  persistée.
- En cas d'échec, les étapes complétées disposant d'une compensation sont
  compensées en ordre inverse avec des clés d'idempotence stables.
- Une compensation échouée bloque l'exécution (`blocked`) et émet
  `workflow.compensation.failed` / `workflow.run.blocked` ; corrigez le handler
  puis appelez `workflow.run.resume` pour rejouer les compensations échouées.
- Les résultats des handlers sont stockés sous une clé d'idempotence ; rejouer
  une étape après un crash réutilise le résultat persisté sans double effet.
- `kernel.sagas.recover()` traite les timers échus et reprend les exécutions non
  terminales.

### Timers, tâches humaines et signaux

- Les timers sont persistés avec une clé unique, déclenchés une seule fois (le
  changement de statut précède les callbacks), restaurés après redémarrage et
  pilotés par une horloge injectable.
- Les tâches humaines capturent assignation, rôle/file, schéma de formulaire,
  échéance et politique d'escalade. Les décisions tracent acteur et date et
  reprennent l'exécution ; l'expiration applique le réassignement ou
  l'annulation et émet des événements.
- Les signaux sont mis en tampon par défaut ou rejetés selon `signalPolicy` ;
  un signal arrivé avant son étape d'attente n'est jamais perdu silencieusement.

### Versioning et traces

- Les versions de définition sont immuables ; une republication identique est
  idempotente et la mutation d'une version existante est refusée.
- Les exécutions en cours conservent leur version. La migration est explicite et
  refusée lorsqu'une clé d'étape disparaît (`WORKFLOW_VERSION_INCOMPATIBLE`).
- Les traces forment une timeline ordonnée des étapes, signaux, timers, tâches,
  compensations et erreurs, avec `replay()` déterministe et preuve d'audit.

### Hooks

Des `WorkflowHooks` optionnels peuvent signer les traces via `@raiton/vault` et
transmettre les preuves d'audit à `@raiton/compliance` ; un hook en échec ne
casse jamais une transition. Aucun fournisseur LLM ni ORM n'est couplé au noyau.

## Documentation

- [Démarrage rapide & vue d'ensemble](./README.fr.md) (ce fichier)
- [Catalogue d'erreurs](./docs/errors.fr.md) — [english](./docs/errors.md)
- [Guide de migration](./docs/migrations.fr.md) — [english](./docs/migrations.md)
- [Résumé agent](./llms.txt) et [AGENTS.md](./AGENTS.md)

## Tests

```bash
bun install
bun run typecheck
bun test tests
```

La suite couvre l'API publique et la classification Artifact Bridge, la
configuration et la validation fail-closed, les sagas/compensation/reprise, les
timers durables, les tâches humaines/escalade, les signaux, le versioning et
les migrations, l'isolation multi-tenant, la rédaction des secrets dans
événements/audits, les hooks, les surfaces REST/GraphQL/MCP/CQRS/Studio, la CLI
et la génération de persistance, ainsi que la parité de contrat entre les
adaptateurs mémoire et fichier JSON.

Le mode déterministe est fourni par l'horloge injectable (`now`) et
`MemoryWorkflowAdapter` ou `JsonFileWorkflowAdapter`.

## Modes de déploiement

- **Mono-processus / tests** : `MemoryWorkflowAdapter` ou `JsonFileWorkflowAdapter`.
- **Production** : adaptateur ORM généré (`raiton workflow generate --orm ...`)
  lié à votre client ORM, avec les queues `workflow-timers` et
  `workflow-human-tasks` et le scheduler de maintenance.
- **Multi-tenant** : `multiTenant: true` ; le tenant est résolu côté serveur et
  les ressources absentes, inconnues ou étrangères produisent le même refus.

## Principes

- Noyau ORM-agnostique ; aucun client de base concret importé.
- Configuration et validation d'adaptateur fail-closed.
- Aucun secret dans les logs, événements, traces ou snapshots ; les entrées sont
  assainies.
- Un handler CQRS par action ; toutes les surfaces délèguent aux mêmes services.
- Documentation bilingue : anglais par défaut (`README.md`, `docs/*.md`) et
  français (`README.fr.md`, `docs/*.fr.md`).

## Licence

MIT
