import { loadConfig } from "../core/config.js"
import { MemError } from "../errors.js"
import { data, error } from "../output.js"
import type { Config, Issue } from "../schema/types.js"
import { loadAll, findByType } from "../store/store.js"

interface CountFlags {
  statuses: string[]
  priorities: number[]
  labels: string[]
  epic: string | undefined
  noEpic: boolean
}

function parseCountFlags(args: string[]): CountFlags {
  const statuses: string[] = []
  const priorities: number[] = []
  const labels: string[] = []
  let epic: string | undefined
  let noEpic = false

  for (let i = 0; i < args.length; i++) {
    const key = args[i]
    switch (key) {
      case "--status": {
        const val = args[++i]
        if (val !== undefined) statuses.push(val)
        break
      }
      case "--priority": {
        const val = args[++i]
        if (val !== undefined) priorities.push(Number(val))
        break
      }
      case "--label": {
        const val = args[++i]
        if (val !== undefined) labels.push(val)
        break
      }
      case "--epic":
        if (i + 1 < args.length) {
          epic = args[++i]
        }
        break
      case "--no-epic":
        noEpic = true
        break
    }
  }

  return { statuses, priorities, labels, epic, noEpic }
}

function validateCountFlags(flags: CountFlags, config: Config): void {
  if (flags.epic !== undefined && flags.noEpic) {
    throw new MemError(
      "INPUT_ERROR",
      "--epic and --no-epic are mutually exclusive",
    )
  }

  for (const status of flags.statuses) {
    if (!config.statuses.some((s) => s.name === status)) {
      throw new MemError("VALIDATION_ERROR", `Unknown status: ${status}`)
    }
  }

  for (const p of flags.priorities) {
    if (!Number.isInteger(p) || p < 0 || p > 4) {
      throw new MemError("VALIDATION_ERROR", `Invalid priority: ${String(p)}`)
    }
  }

  if (config.labels) {
    for (const label of flags.labels) {
      if (!config.labels.includes(label)) {
        throw new MemError(
          "LABEL_NOT_ALLOWED",
          `Label not in configured list: ${label}`,
        )
      }
    }
  }
}

function filterIssues(issues: Issue[], flags: CountFlags): Issue[] {
  let filtered = issues

  if (flags.labels.length > 0) {
    filtered = filtered.filter((i) =>
      i.labels?.some((l) => flags.labels.includes(l.value)),
    )
  }

  if (flags.statuses.length > 0) {
    const set = new Set(flags.statuses)
    filtered = filtered.filter((i) => set.has(i.status))
  }

  if (flags.priorities.length > 0) {
    const set = new Set(flags.priorities)
    filtered = filtered.filter((i) => set.has(i.priority))
  }

  if (flags.epic !== undefined) {
    filtered = filtered.filter((i) => i.epic_id === flags.epic)
  }

  if (flags.noEpic) {
    filtered = filtered.filter((i) => i.epic_id === undefined)
  }

  return filtered
}

export async function count(cwd: string, args: string[]): Promise<void> {
  try {
    const config = await loadConfig(cwd)
    const flags = parseCountFlags(args)
    validateCountFlags(flags, config)

    const entities = await loadAll(cwd)
    let issues = findByType<Issue>(entities, "issue")

    issues = filterIssues(issues, flags)

    data({ count: issues.length })
  } catch (err) {
    if (err instanceof MemError) {
      error(err.code, err.message)
      process.exitCode = 1
    } else {
      throw err
    }
  }
}
