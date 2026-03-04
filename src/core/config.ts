import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { MemError } from "../errors.js"
import type { Config } from "../schema/types.js"

export async function loadConfig(cwd: string): Promise<Config> {
  const configPath = join(cwd, ".mem", "config.json")

  let raw: string
  try {
    raw = await readFile(configPath, "utf-8")
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new MemError("NOT_INITIALIZED", ".mem/ not found; run mem init first")
    }
    throw err
  }

  const config = JSON.parse(raw) as Config
  validateConfig(config)
  return config
}

function validateConfig(config: Config): void {
  const { statuses, default_status } = config

  if (!Array.isArray(statuses) || statuses.length < 2) {
    throw new MemError("VALIDATION_ERROR", "Config must have at least 2 statuses")
  }

  const names = new Set<string>()
  for (const s of statuses) {
    if (names.has(s.name)) {
      throw new MemError("VALIDATION_ERROR", `Duplicate status name: ${s.name}`)
    }
    names.add(s.name)
  }

  if (!names.has(default_status)) {
    throw new MemError(
      "VALIDATION_ERROR",
      `default_status "${default_status}" is not a configured status`,
    )
  }

  const defaultEntry = statuses.find((s) => s.name === default_status)
  if (defaultEntry?.terminal) {
    throw new MemError(
      "VALIDATION_ERROR",
      "default_status must not be a terminal status",
    )
  }

  if (config.enforce_blockers) {
    for (const name of config.enforce_blockers) {
      if (!names.has(name)) {
        throw new MemError(
          "VALIDATION_ERROR",
          `enforce_blockers references unknown status: ${name}`,
        )
      }
    }
  }

  if (config.labels) {
    const seen = new Set<string>()
    for (const label of config.labels) {
      if (label !== label.toLowerCase()) {
        throw new MemError("VALIDATION_ERROR", `Label must be lowercase: ${label}`)
      }
      if (/\s/.test(label)) {
        throw new MemError("VALIDATION_ERROR", `Label must not contain spaces: ${label}`)
      }
      if (label.length > 50) {
        throw new MemError("VALIDATION_ERROR", `Label exceeds 50 characters: ${label}`)
      }
      if (seen.has(label)) {
        throw new MemError("VALIDATION_ERROR", `Duplicate label: ${label}`)
      }
      seen.add(label)
    }
  }
}
