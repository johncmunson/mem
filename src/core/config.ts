import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { MemError } from "../errors.js"
import { ConfigSchema } from "../schema/types.js"
import type { Config } from "../schema/types.js"

const FullConfigSchema = ConfigSchema.superRefine((config, ctx) => {
  const { statuses, default_status } = config

  if (statuses.length < 2) {
    ctx.addIssue({
      code: "custom",
      message: "Config must have at least 2 statuses",
    })
    return
  }

  const names = new Set<string>()
  for (const s of statuses) {
    if (names.has(s.name)) {
      ctx.addIssue({
        code: "custom",
        message: `Duplicate status name: ${s.name}`,
      })
      return
    }
    names.add(s.name)
  }

  if (!names.has(default_status)) {
    ctx.addIssue({
      code: "custom",
      message: `default_status "${default_status}" is not a configured status`,
    })
    return
  }

  const defaultEntry = statuses.find((s) => s.name === default_status)
  if (defaultEntry?.terminal) {
    ctx.addIssue({
      code: "custom",
      message: "default_status must not be a terminal status",
    })
    return
  }

  if (config.enforce_blockers) {
    for (const name of config.enforce_blockers) {
      if (!names.has(name)) {
        ctx.addIssue({
          code: "custom",
          message: `enforce_blockers references unknown status: ${name}`,
        })
        return
      }
    }
  }

  if (config.labels) {
    const seen = new Set<string>()
    for (const label of config.labels) {
      if (label !== label.toLowerCase()) {
        ctx.addIssue({
          code: "custom",
          message: `Label must be lowercase: ${label}`,
        })
        return
      }
      if (/\s/.test(label)) {
        ctx.addIssue({
          code: "custom",
          message: `Label must not contain spaces: ${label}`,
        })
        return
      }
      if (label.length > 50) {
        ctx.addIssue({
          code: "custom",
          message: `Label exceeds 50 characters: ${label}`,
        })
        return
      }
      if (seen.has(label)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate label: ${label}`,
        })
        return
      }
      seen.add(label)
    }
  }
})

export async function loadConfig(cwd: string): Promise<Config> {
  const configPath = join(cwd, ".mem", "config.json")

  let raw: string
  try {
    raw = await readFile(configPath, "utf-8")
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new MemError(
        "NOT_INITIALIZED",
        ".mem/ not found; run mem init first",
      )
    }
    throw err
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new MemError("VALIDATION_ERROR", "Config file contains invalid JSON")
  }

  const result = FullConfigSchema.safeParse(parsed)
  if (!result.success) {
    throw new MemError(
      "VALIDATION_ERROR",
      result.error.issues[0]?.message ?? "Invalid config",
    )
  }

  return result.data
}
