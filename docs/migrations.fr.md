# Guide de migration

[English](./migrations.md) | **Français**

## Contrat d'adaptateur

`WorkflowAdapter` est versionné via `adapter.version` et validé explicitement
avant la première requête. Toute rupture du contrat (forme des repositories,
opération requise, sémantique de transaction) est une rupture majeure. Pour
mettre à jour :

1. Régénérez l'adaptateur (`raiton workflow generate --orm <orm> --patch`) ou
   mettez à jour votre adaptateur personnalisé.
2. Implémentez chaque opération nommée par `WORKFLOW_ADAPTER_INCOMPLETE`.
3. Rejouez la suite de contrat (`bun test tests`).

## Configuration

La configuration est validée au démarrage. Une capacité inconnue, une
dépendance manquante, une valeur hors bornes ou un secret absent est refusé via
`WORKFLOW_CONFIG_INVALID`, `WORKFLOW_CAPABILITY_DEPENDENCY` ou
`WORKFLOW_SECRET_MISSING`. Le champ `capabilities` est écrit avec les noms
canoniques (`foundation`, `sagas`, `compensation`, `timers`, `human-tasks`,
`versioning`, `traces`) ; les codes numériques (`001`–`007`) restent acceptés
en entrée.

## Définitions et versions

Une définition est immuable par version. Publier une nouvelle `version` remplace
la version active pour les nouvelles exécutions, tandis que les exécutions en
cours conservent leur `definitionVersion`. Utilisez `workflow.run.migrate` (ou
`POST /workflows/runs/:id/migrate`) uniquement si la version cible contient
encore toutes les clés d'étapes de la version courante ; sinon la migration est
refusée avec `WORKFLOW_VERSION_INCOMPATIBLE`. Les lignes d'étapes manquantes des
étapes ajoutées sont créées automatiquement et l'exécution reprend à son étape
courante.

## Manifeste de persistance

`raiton-workflow.persistence.json` enregistre l'ORM, le dialecte, le préfixe de
tables, les capacités et les fichiers générés. `raiton workflow doctor` signale
les migrations en attente sans les appliquer automatiquement en production.
Régénérez explicitement avec `raiton workflow generate --patch` ; la zone
d'extension est préservée.
