import { loadConfig } from "../core/config.js"
import { sortIssues, toListItem } from "../core/query.js"
import type { SortDirection, SortField } from "../core/query.js"
import { MemError } from "../errors.js"
import { data, error } from "../output.js"
import type { Config, Issue } from "../schema/types.js"
import { loadAll, findByType } from "../store/store.js"

function parseListFlags(args: string[]): {
  statuses: string[]
  priorities: number[]
  labels: string[]
  epic: string | undefined
  noEpic: boolean
  sort: string | undefined
  asc: boolean
  desc: boolean
  limit: number | undefined
} {
  const statuses: string[] = []
  const priorities: number[] = []
  const labels: string[] = []
  let epic: string | undefined
  let noEpic = false
  let sort: string | undefined
  let asc = false
  let desc = false
  let limit: number | undefined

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
      case "--sort":
        if (i + 1 < args.length) {
          sort = args[++i]
        }
        break
      case "--asc":
        asc = true
        break
      case "--desc":
        desc = true
        break
      case "--limit":
        if (i + 1 < args.length) {
          limit = Number(args[++i])
        }
        break
    }
  }

  return { statuses, priorities, labels, epic, noEpic, sort, asc, desc, limit }
}

const VALID_SORT_FIELDS = new Set(["created_at", "updated_at", "priority", "status", "title"])

function validateListFlags(
  flags: ReturnType<typeof parseListFlags>,
  config: Config,
): void {
  if (flags.epic !== undefined && flags.noEpic) {
    throw new MemError("INPUT_ERROR", "--epic and --no-epic are mutually exclusive")
  }

  if (flags.asc && flags.desc) {
    throw new MemError("INPUT_ERROR", "--asc and --desc are mutually exclusive")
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
        throw new MemError("LABEL_NOT_ALLOWED", `Label not in configured list: ${label}`)
      }
    }
  }

  if (flags.sort !== undefined && !VALID_SORT_FIELDS.has(flags.sort)) {
    throw new MemError("VALIDATION_ERROR", `Invalid sort field: ${flags.sort}`)
  }

  if (flags.limit !== undefined && (!Number.isInteger(flags.limit) || flags.limit < 1)) {
    throw new MemError("VALIDATION_ERROR", "Limit must be a positive integer")
  }
}

function filterIssues(
  issues: Issue[],
  flags: ReturnType<typeof parseListFlags>,
): Issue[] {
  let filtered = issues

  if (flags.statuses.length > 0) {
    const set = new Set(flags.statuses)
    filtered = filtered.filter((i) => set.has(i.status))
  }

  if (flags.priorities.length > 0) {
    const set = new Set(flags.priorities)
    filtered = filtered.filter((i) => set.has(i.priority))
  }

  if (flags.labels.length > 0) {
    filtered = filtered.filter((i) =>
      i.labels?.some((l) => flags.labels.includes(l.value)),
    )
  }

  if (flags.epic !== undefined) {
    filtered = filtered.filter((i) => i.epic_id === flags.epic)
  }

  if (flags.noEpic) {
    filtered = filtered.filter((i) => i.epic_id === undefined)
  }

  return filtered
}

async function listIssues(cwd: string, config: Config, args: string[]): Promise<void> {
  const flags = parseListFlags(args)
  validateListFlags(flags, config)

  const entities = await loadAll(cwd)
  let issues = findByType<Issue>(entities, "issue")

  issues = filterIssues(issues, flags)

  const sortField: SortField = flags.sort !== undefined ? (flags.sort as SortField) : "created_at"
  const sortDir: SortDirection =
    flags.asc ? "asc" :
    flags.desc ? "desc" :
    sortField === "priority" ? "asc" : "desc"

  issues = sortIssues(issues, sortField, sortDir, config)

  if (flags.limit !== undefined) {
    issues = issues.slice(0, flags.limit)
  }

  data(issues.map(toListItem))
}

export async function list(
  cwd: string,
  subcommand: string | undefined,
  args: string[],
): Promise<void> {
  try {
    const config = await loadConfig(cwd)

    switch (subcommand) {
      case "issues":
        await listIssues(cwd, config, args)
        break
      default:
        error("UNKNOWN_COMMAND", `Unknown list target: ${subcommand ?? ""}`)
        process.exitCode = 1
    }
  } catch (err) {
    if (err instanceof MemError) {
      error(err.code, err.message)
      process.exitCode = 1
    } else {
      throw err
    }
  }
}
