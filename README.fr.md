# @raiton/workflow — Workflows durables

[English](./README.md) | **Français**

> Sagas, compensation, timers, tâches humaines, versioning et traces.

**Famille** : Application Services & DX  
**Framework cible** : Raiton `6.22.0-beta.48`

## Rôle

`@raiton/workflow` fournit les workflows durables : sagas, compensations, timers, tâches humaines, signaux, versioning et traces. Il complète les queues et CQRS de Raiton pour les processus longs et critiques, comme les DSR, l'onboarding, les commandes et les agents avec approbation.

## Capacités

| Capacité | Description | Dépend de |
|---|---|---|
| `sagas` | Définition d'étapes, transitions, états, signaux et reprise après crash. | — |
| `compensation` | Actions compensatoires par étape, idempotence et ordre inverse. | sagas |
| `timers` | Échéances, rappels, délais et reprise avec horloge injectable. | sagas |
| `human-tasks` | Tâches humaines, assignation, formulaire, décision et expiration. | sagas |
| `versioning` | Versions de définition, compatibilité des exécutions en cours et migration. | sagas |
| `traces` | Timeline, étapes, erreurs, compensations et replay. | sagas |

## Surfaces

- **REST** : routes générées depuis les contrats schema-first.
- **GraphQL** : surface optionnelle déléguée aux mêmes handlers et gardes.
- **MCP** : `workflow.start`, `workflow.signal`, `workflow.status`, `workflow.tasks`.
- **CLI** : `raiton workflow init`, `raiton workflow start`, `raiton workflow inspect`, `raiton workflow doctor`.
- **Studio** : ressources d'administration générées depuis les contrats.

## Dépendances

- **Raiton** : CQRS, files, events, scheduler, outbox et observabilité.
- **`@raiton/auth`** : acteurs, rôles et scopes des tâches humaines.
- **`@raiton/notify`** : notifications d'échéance et d'escalade.
- **`@raiton/agents`** : approbations d'agents durables.
- **`@raiton/compliance`** : DSR et preuves.
- **`@raiton/studio`** : inspection et tâches humaines.

## Standard « Raiton Bolt 2026 »

- [x] Capacités activables et configuration validée.
- [x] Contrat d'adaptateur + in-memory + génération ORM.
- [x] Contrats schema-first → REST, OpenAPI, client, MCP, structured outputs.
- [x] CQRS, événements, files, outbox et idempotence.
- [x] CLI, diagnostic, migrations et ressources Studio.
- [x] Hooks vault, compliance et IA.
- [x] Documentation FR/EN, tests et snapshots de contrats.

## Démarrer avec SpecKit

> Le scaffold `.specify/` et les skills `.agents/skills/` sont mutualisés depuis `raiton-auth`. Copier ces dossiers dans le module (ou exécuter SpecKit depuis le dépôt du module) avant de lancer les commandes.

```bash
# Depuis le dossier du module
$speckit-clarify specs/001-workflow-foundation/spec.md
$speckit-plan specs/001-workflow-foundation/spec.md
$speckit-tasks specs/001-workflow-foundation/spec.md
```
