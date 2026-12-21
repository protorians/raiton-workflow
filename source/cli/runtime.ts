import fs from "node:fs"
import path from "node:path"
import {pathToFileURL} from "node:url"
import {loadModuleConfig, resolveWorkflowConfig, writeModuleConfig} from "../config.ts"
import type {WorkflowModuleConfig, WorkflowModuleConfigInput} from "../types.ts"

export function projectExists(workdir: string): boolean {
  return fs.existsSync(path.join(workdir, "package.json"))
}

export async function loadResolvedConfig(workdir: string): Promise<WorkflowModuleConfig> {
  return resolveWorkflowConfig((await loadModuleConfig(workdir)) ?? {})
}

export function parseInput(value: unknown): unknown {
  if (value === undefined || value === null || value === "") return undefined
  if (typeof value !== "string") return value
  const candidatePath = path.resolve(value)
  if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
    return JSON.parse(fs.readFileSync(candidatePath, "utf-8"))
  }
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

export function parseValue(value: string): unknown {
  const trimmed = value.trim()
  if (trimmed === "true") return true
  if (trimmed === "false") return false
  if (trimmed === "null") return null
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed)
  if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return value
    }
  }
  return value
}

export function boolean(value: unknown, fallback = false): boolean {
  if (value === undefined) return fallback
  if (typeof value === "boolean") return value
  return String(value) === "true" || String(value) === "1"
}

export function list(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).flatMap(item => item.split(",")).map(item => item.trim()).filter(Boolean)
  if (typeof value === "string") return value.split(",").map(item => item.trim()).filter(Boolean)
  return []
}

export async function loadDefinitionInput(workdir: string, value: unknown): Promise<unknown> {
  if (!value) return null
  if (typeof value !== "string") return value
  const candidate = path.isAbsolute(value) ? value : path.join(workdir, value)
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    if (candidate.endsWith(".json")) return JSON.parse(fs.readFileSync(candidate, "utf-8"))
    const module = await import(pathToFileURL(candidate).href)
    return module.default ?? module
  }
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}

export {loadModuleConfig, writeModuleConfig, resolveWorkflowConfig}
export type {WorkflowModuleConfig, WorkflowModuleConfigInput}
