import "reflect-metadata"
import {describe, expect, it} from "bun:test"
import fs from "node:fs"
import path from "node:path"
import {resolveArtifacts} from "raiton/core"
import * as pkg from "../source/index.ts"
import * as artifacts from "../source/artifacts.ts"

const packageRoot = path.join(import.meta.dir, "..")

describe("@raiton/workflow public surface", () => {
  it("exposes the package barrel", () => {
    expect(pkg.PACKAGE_NAME).toBe("@raiton/workflow")
    expect(typeof pkg.createWorkflowKernel).toBe("function")
    expect(pkg.MemoryWorkflowAdapter).toBeDefined()
    expect(pkg.WorkflowPlugin).toBeDefined()
    expect(pkg.WorkflowError).toBeDefined()
  })

  it("declares its manifest name, entry point, bridge and CLI", async () => {
    const manifest = await Bun.file(new URL("../package.json", import.meta.url)).json()
    expect(manifest.name).toBe("@raiton/workflow")
    expect(manifest.main).toBe("./source/index.ts")
    expect(manifest.raiton?.artifacts).toBe("./source/artifacts.ts")
    expect(manifest.raiton?.cli).toBe("./main.console.ts")
    expect(fs.existsSync(path.join(packageRoot, "source/artifacts.ts"))).toBe(true)
    expect(fs.existsSync(path.join(packageRoot, "main.console.ts"))).toBe(true)
    expect(fs.existsSync(path.join(packageRoot, "source/bin/index.ts"))).toBe(true)
    expect(fs.existsSync(path.join(packageRoot, "README.md"))).toBe(true)
    expect(fs.existsSync(path.join(packageRoot, "README.fr.md"))).toBe(true)
    expect(fs.existsSync(path.join(packageRoot, "README.en.md"))).toBe(false)
  })

  it("exposes mountable artifacts through the Artifact Bridge", () => {
    expect(artifacts.WorkflowPlugin).toBeDefined()
    expect(typeof artifacts.workflowHealth).toBe("function")
    expect(artifacts.WorkflowController).toBeDefined()
    expect(artifacts.WorkflowMaintenanceScheduler).toBeDefined()
    expect(artifacts.WorkflowTimerProcessor).toBeDefined()
    expect(artifacts.WorkflowTaskProcessor).toBeDefined()
    expect(artifacts.WorkflowMcpServer).toBeDefined()
    expect(artifacts.WorkflowGraphQLResolver).toBeDefined()
    expect(artifacts.WORKFLOW_EVENTS).toBeDefined()
  })

  it("is mountable by the Raiton bridge classifier", () => {
    const resolved = resolveArtifacts(artifacts)
    expect(resolved.find(artifact => artifact.name === "WorkflowPlugin")?.kind).toBe("plugin")
    expect(resolved.find(artifact => artifact.name === "WorkflowController")?.kind).toBe("controller")
    expect(resolved.find(artifact => artifact.name === "WorkflowMaintenanceScheduler")?.kind).toBe("scheduler")
    expect(resolved.find(artifact => artifact.name === "WorkflowMcpServer")?.kind).toBe("mcp")
  })

  it("publishes export subpaths that resolve to files", async () => {
    const manifest = await Bun.file(new URL("../package.json", import.meta.url)).json()
    for (const target of Object.values(manifest.exports) as string[]) {
      if (target.includes("*")) continue
      expect(fs.existsSync(path.join(packageRoot, target))).toBe(true)
    }
    for (const file of manifest.files as string[]) {
      expect(fs.existsSync(path.join(packageRoot, file))).toBe(true)
    }
  })
})
