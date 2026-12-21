import "reflect-metadata"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import {afterEach, beforeEach, describe, expect, it} from "bun:test"
import "./helpers.ts"
import {WorkflowCliService} from "../source/cli/service.ts"
import {applyPlan, buildPlan, checkAgainstManifest, generationCatalog, MANIFEST_FILE, readManifest} from "../source/persistence/generator.ts"
import {WorkflowRuntime} from "../source/kernel.ts"

let workdir: string

beforeEach(() => {
  workdir = fs.mkdtempSync(path.join(os.tmpdir(), "raiton-workflow-"))
  fs.writeFileSync(path.join(workdir, "package.json"), JSON.stringify({name: "fixture", dependencies: {}}))
})

afterEach(() => {
  WorkflowRuntime.reset()
  fs.rmSync(workdir, {recursive: true, force: true})
})

describe("persistence generation", () => {
  it("generates only entities of active capabilities", () => {
    const plan = buildPlan({
      workdir,
      orm: "drizzle",
      dialect: "postgres",
      capabilities: ["foundation", "sagas", "timers"],
      artifacts: ["schema", "model", "repository", "migration", "adapter"],
    })
    expect(plan.entities).toContain("WorkflowRun")
    expect(plan.entities).toContain("Timer")
    expect(plan.entities).not.toContain("HumanTask")
    expect(plan.files.some(file => file.capability === "human-tasks")).toBe(false)
    const applied = applyPlan({
      workdir,
      orm: "drizzle",
      dialect: "postgres",
      capabilities: ["foundation", "sagas", "timers"],
      artifacts: ["schema", "model", "repository", "migration", "adapter"],
      mode: "create",
    }, plan)
    expect(applied.conflicts).toEqual([])
    expect(applied.applied.length).toBeGreaterThan(0)
    for (const file of plan.files) expect(fs.existsSync(path.join(workdir, file.path))).toBe(true)
    const manifest = readManifest(workdir).manifest!
    expect(manifest.orm).toBe("drizzle")
    expect(manifest.capabilities).toEqual(["foundation", "sagas", "timers"])
    expect(manifest.entities.some(entity => entity.name === "Timer")).toBe(true)
    expect(fs.existsSync(path.join(workdir, MANIFEST_FILE))).toBe(true)
  })

  it("builds plans for every supported ORM and never emits secrets", () => {
    for (const orm of ["prisma", "drizzle", "typeorm", "kysely", "sequelize", "generic"] as const) {
      const plan = buildPlan({
        workdir,
        orm,
        dialect: "postgres",
        capabilities: ["foundation", "sagas", "compensation", "timers", "human-tasks", "versioning", "traces"],
        artifacts: ["schema", "model", "repository", "migration", "adapter"],
      })
      expect(plan.files.length).toBeGreaterThan(0)
      expect(plan.files.every(file => file.content.includes("@raiton-workflow-generated"))).toBe(true)
      expect(plan.files.some(file => /password\s*[:=]\s*["'][^"']+["']/.test(file.content))).toBe(false)
    }
  })

  it("preserves the extension zone in patch mode and detects unmarked files", () => {
    const base = {
      workdir,
      orm: "drizzle" as const,
      dialect: "postgres" as const,
      capabilities: ["foundation", "sagas"],
      entities: ["WorkflowRun"],
      artifacts: ["repository" as const],
      mode: "patch" as const,
    }
    const plan = buildPlan(base)
    applyPlan(base, plan)
    const target = path.join(workdir, plan.files[0].path)
    const content = fs.readFileSync(target, "utf-8").replace(
      "// Zone d'extension conservée lors des régénérations.",
      "// CUSTOM ENRICHMENT",
    )
    fs.writeFileSync(target, content, "utf-8")
    const next = buildPlan(base)
    const applied = applyPlan(base, next)
    expect(applied.conflicts).toEqual([])
    expect(fs.readFileSync(target, "utf-8")).toContain("// CUSTOM ENRICHMENT")

    const unmarked = path.join(workdir, next.files[0].path)
    fs.writeFileSync(unmarked, "export const manual = true\n", "utf-8")
    const conflict = applyPlan(base, buildPlan(base))
    expect(conflict.conflicts.some(item => item.path === next.files[0].path)).toBe(true)
  })

  it("exposes a catalog and checks manifest consistency", () => {
    const catalog = generationCatalog(["sagas", "human-tasks"], "HumanTask")
    expect(catalog).toHaveLength(1)
    expect(catalog[0].capability).toBe("human-tasks")
    expect(catalog[0].entities[0].dependencies).toContain("WorkflowRun")
    const base = {
      workdir, orm: "prisma" as const, dialect: "postgres" as const,
      capabilities: ["foundation", "sagas"], entities: ["WorkflowRun"], artifacts: ["model" as const], mode: "create" as const,
    }
    applyPlan(base, buildPlan(base))
    expect(() => checkAgainstManifest(workdir, "prisma")).not.toThrow()
    expect(() => checkAgainstManifest(workdir, "drizzle")).toThrow()
  })
})

describe("CLI", () => {
  it("initializes configuration, manifest and CLI manifest", async () => {
    const cli = new WorkflowCliService(workdir)
    const init = await cli.init({
      yes: true,
      capabilities: "sagas,timers,human-tasks,traces",
      orm: "drizzle",
      withPersistence: true,
    })
    expect(init.code).toBe(0)
    const config = JSON.parse(fs.readFileSync(path.join(workdir, "raiton-workflow.config.json"), "utf-8"))
    expect(config.capabilities).toEqual(["foundation", "sagas", "timers", "human-tasks", "traces"])
    expect(config.persistence.orm).toBe("drizzle")
    expect(fs.existsSync(path.join(workdir, "main.console.ts"))).toBe(true)
    expect(fs.existsSync(path.join(workdir, MANIFEST_FILE))).toBe(true)
    expect((init.data as any).files).toContain(MANIFEST_FILE)
  })

  it("refuses to overwrite an existing config without --force/--yes", async () => {
    const cli = new WorkflowCliService(workdir)
    await cli.init({yes: true, capabilities: "sagas"})
    const second = await cli.init({capabilities: "timers"})
    expect(second.code).toBe(3)
    expect((second.data as any).error).toBe(true)
    const forced = await cli.init({yes: true, capabilities: "sagas,timers"})
    expect(forced.code).toBe(0)
  })

  it("reports an actionable diagnostic and handles errors with stable exit codes", async () => {
    const cli = new WorkflowCliService(workdir)
    const init = await cli.init({yes: true, capabilities: "sagas", orm: "drizzle"})
    expect(init.code).toBe(0)
    const doctor = await cli.doctor({})
    expect(doctor.code).toBe(4)
    expect((doctor.data as any).status).toBe("degraded")
    expect((doctor.data as any).pendingMigrations).toContain("drizzle:initial")
    expect((doctor.data as any).checks.find((check: any) => check.name === "migrations").remediation).toContain("raiton workflow generate")

    const unknown = await cli.init({force: true, capabilities: "nope"})
    expect(unknown.code).toBe(2)
    expect((unknown.data as any).code).toBe("WORKFLOW_CAPABILITY_UNKNOWN")

    const missingRun = await cli.inspect({})
    expect(missingRun.code).toBe(1)
    expect((missingRun.data as any).code).toBe("RUN_ID_REQUIRED")
  })

  it("starts and inspects a workflow in JSON mode with definitions from file", async () => {
    const cli = new WorkflowCliService(workdir)
    await cli.init({yes: true, capabilities: "sagas,compensation,timers,human-tasks,versioning,traces"})
    const definitionFile = path.join(workdir, "approval.json")
    fs.writeFileSync(definitionFile, JSON.stringify({
      name: "approval-flow",
      steps: [{key: "approval", type: "wait-signal", signal: {name: "approved"}}],
    }))
    const started = await cli.start({
      workflowName: "approval-flow",
      definition: definitionFile,
      input: JSON.stringify({requestId: "r-1"}),
      actorId: "cli-user",
    })
    expect(started.code).toBe(0)
    const run = (started.data as any).run
    expect(run.status).toBe("waiting")
    const inspected = await cli.inspect({run: run.id})
    expect(inspected.code).toBe(0)
    expect((inspected.data as any).run.id).toBe(run.id)
    expect((inspected.data as any).trace.length).toBeGreaterThan(0)
    await WorkflowRuntime.require().sagas.signal(run.id, "approved", {by: "cli-user"}, {actorId: "cli-user"})
    const completed = await cli.inspect({run: run.id})
    expect((completed.data as any).run.status).toBe("completed")
  })

  it("generates persistence artifacts via the CLI", async () => {
    const cli = new WorkflowCliService(workdir)
    await cli.init({yes: true, capabilities: "sagas,timers"})
    const generated = await cli.generate({orm: "kysely", dialect: "sqlite"})
    expect(generated.code).toBe(0)
    expect((generated.data as any).files.length).toBeGreaterThan(0)
    expect((generated.data as any).manifest).toBe(MANIFEST_FILE)
    const doctor = await cli.doctor({orm: "kysely"})
    expect((doctor.data as any).status).toBe("healthy")
  })
})
