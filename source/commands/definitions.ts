import {RaitonCommand} from "raiton/core"
import type {Command} from "commander"
import {WorkflowCliService, type CliResult} from "../cli/service.ts"

function emit(result: CliResult, options: Record<string, any> = {}): void {
  if (result.data !== undefined) {
    if (options.json || options.ci) {
      process.stdout.write(JSON.stringify({
        code: result.code,
        ...((result.data && typeof result.data === "object") ? result.data as object : {result: result.data}),
      }) + "\n")
    } else if (result.message) {
      process.stdout.write(`${result.message}\n`)
    } else if (typeof result.data === "string") {
      process.stdout.write(`${result.data}\n`)
    } else {
      process.stdout.write(JSON.stringify(result.data, null, 2) + "\n")
    }
  } else if (result.message) {
    if (options.json || options.ci) process.stdout.write(JSON.stringify({code: result.code, message: result.message}) + "\n")
    else process.stdout.write(`${result.message}\n`)
  }
  process.exitCode = result.code
}

export abstract class WorkflowDomainCommand extends RaitonCommand {
  protected readonly service: WorkflowCliService

  constructor(cli: Command, workdir: string, appdir = "") {
    super(cli, workdir, appdir)
    this.service = new WorkflowCliService(workdir)
  }

  protected get workflowParent(): Command {
    const existing = this.cli.commands.find(command => command.name() === "workflow")
    if (existing) return existing
    return this.cli
      .command("workflow")
      .description("Workflows durables : sagas, compensation, timers et tâches humaines (@raiton/workflow)")
  }

  protected options(command: any): Record<string, any> {
    if (command && typeof command.opts === "function") return command.opts()
    return command && typeof command === "object" ? command : {}
  }

  protected async done(result: CliResult | Promise<CliResult>, options: Record<string, any> = {}): Promise<void> {
    emit(await result, options)
  }
}

export class InitCommand extends WorkflowDomainCommand {
  readonly name = "init"
  readonly description = "Configure @raiton/workflow dans une application Raiton"
  readonly version = "0.1.0-beta.2"

  register(): void {
    this.cli.command("init")
      .description(this.description)
      .option("--yes", "Mode non interactif")
      .option("--capabilities <liste>", "Capacités séparées par des virgules (foundation, sagas, compensation, timers, human-tasks, versioning, traces)")
      .option("--orm <orm>", "prisma, drizzle, typeorm, kysely, sequelize, generic")
      .option("--dialect <dialect>", "postgres, mysql, sqlite")
      .option("--directory <directory>", "Répertoire de persistance")
      .option("--multi-tenant", "Active le mode multi-tenant")
      .option("--definitions <fichier>", "Fichier JSON de définitions initiales")
      .option("--with-persistence", "Génère les artefacts de persistance")
      .option("--dry-run", "Aucune écriture")
      .option("--force", "Remplace la configuration existante")
      .option("--json", "Sortie JSON")
      .action((command: Command) => this.done(this.service.init(this.options(command)), this.options(command)))
  }
}

export class StartCommand extends WorkflowDomainCommand {
  readonly name = "start"
  readonly description = "Démarre un workflow avec une entrée validée"
  readonly version = "0.1.0-beta.2"

  register(): void {
    this.cli.command("start")
      .description(this.description)
      .option("--workflow-name <nom>", "Nom de la définition")
      .option("--definition <fichier>", "Définition JSON à publier si absente")
      .option("--input <json|fichier>", "Entrée du workflow")
      .option("--version <version>", "Version de définition")
      .option("--idempotency-key <cle>", "Clé d'idempotence")
      .option("--actor-id <acteur>", "Acteur")
      .option("--tenant-id <tenant>", "Tenant")
      .option("--correlation-id <id>", "Corrélation")
      .option("--json", "Sortie JSON")
      .action((command: Command) => this.done(this.service.start(this.options(command)), this.options(command)))
  }
}

export class InspectCommand extends WorkflowDomainCommand {
  readonly name = "inspect"
  readonly description = "Inspecte une exécution, ses étapes et compensations"
  readonly version = "0.1.0-beta.2"

  register(): void {
    this.cli.command("inspect")
      .description(this.description)
      .option("--run <id>", "Identifiant de l'exécution")
      .option("--tenant-id <tenant>", "Tenant")
      .option("--json", "Sortie JSON")
      .action((command: Command) => this.done(this.service.inspect(this.options(command)), this.options(command)))
  }
}

export class DoctorCommand extends WorkflowDomainCommand {
  readonly name = "doctor"
  readonly description = "Diagnostique les définitions, timers et tâches bloquées"
  readonly version = "0.1.0-beta.2"

  register(): void {
    this.cli.command("doctor")
      .description(this.description)
      .option("--orm <orm>", "ORM attendu dans le manifeste")
      .option("--process-timers", "Traite les timers échus")
      .option("--recover", "Reprend les exécutions non terminales")
      .option("--json", "Sortie JSON")
      .action((command: Command) => this.done(this.service.doctor(this.options(command)), this.options(command)))
  }
}

export class GenerateCommand extends WorkflowDomainCommand {
  readonly name = "generate"
  readonly description = "Génère les artefacts de persistance ORM-agnostiques"
  readonly version = "0.1.0-beta.2"

  register(): void {
    this.cli.command("generate")
      .description(this.description)
      .option("--orm <orm>", "prisma, drizzle, typeorm, kysely, sequelize, generic")
      .option("--dialect <dialect>", "postgres, mysql, sqlite")
      .option("--entity <nom>", "Entité(s) à générer")
      .option("--artifact <nom>", "Artefact(s) à générer")
      .option("--patch", "Met à jour les fichiers générés en préservant la zone d'extension")
      .option("--dry-run", "Aucune écriture")
      .option("--json", "Sortie JSON")
      .action((command: Command) => this.done(this.service.generate(this.options(command)), this.options(command)))
  }
}

const DOMAIN_COMMANDS = [InitCommand, StartCommand, InspectCommand, DoctorCommand, GenerateCommand]

export default class WorkflowCommand extends WorkflowDomainCommand {
  readonly name = "workflow"
  readonly description = "Workflows durables (@raiton/workflow)"
  readonly version = "0.1.0-beta.2"

  register(): void {
    const workflow = this.workflowParent
    for (const CommandClass of DOMAIN_COMMANDS) {
      const command = new CommandClass(workflow, this.workdir, this.appdir)
      command.register()
    }
  }
}

export {WorkflowCommand}
