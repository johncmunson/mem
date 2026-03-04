import { loadConfig } from "../core/config.js"
import {
  sortIssues,
  toListItem,
  toEpicListItem,
  sortEpics,
} from "../core/query.js"
import type {
  SortDirection,
  SortField,
  EpicSortField,
  EpicListItem,
} from "../core/query.js"
import { MemError } from "../errors.js"
import { data, error } from "../output.js"
import type { Config, Epic, Issue } from "../schema/types.js"
import { loadAll, findByType } from "../store/store.js"

// --- Shared flag parsing & validation ---

interface CommonListFlags {
  labels: string[]
  sort: string | undefined
  asc: boolean
  desc: boolean
  limit: number | undefined
}

function parseCommonListFlags(args: string[]): CommonListFlags {
  const labels: string[] = []
  let sort: string | undefined
  let asc = false
  let desc = false
  let limit: number | undefined

  for (let i = 0; i < args.length; i++) {
    const key = args[i]
    switch (key) {
      case "--label": {
        const val = args[++i]
        if (val !== undefined) labels.push(val)
        break
      }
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

  return { labels, sort, asc, desc, limit }
}

function validateCommonListFlags(
  flags: CommonListFlags,
  config: Config,
  validSortFields: Set<string>,
): void {
  if (flags.asc && flags.desc) {
    throw new MemError("INPUT_ERROR", "--asc and --desc are mutually exclusive")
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

  if (flags.sort !== undefined && !validSortFields.has(flags.sort)) {
    throw new MemError("VALIDATION_ERROR", `Invalid sort field: ${flags.sort}`)
  }

  if (
    flags.limit !== undefined &&
    (!Number.isInteger(flags.limit) || flags.limit < 1)
  ) {
    throw new MemError("VALIDATION_ERROR", "Limit must be a positive integer")
  }
}

function filterByLabels<T extends { labels?: { id: string; value: string }[] }>(
  items: T[],
  labels: string[],
): T[] {
  if (labels.length === 0) return items
  return items.filter((item) =>
    item.labels?.some((l) => labels.includes(l.value)),
  )
}

// --- Issue list ---

function parseIssueListFlags(args: string[]) {
  const common = parseCommonListFlags(args)
  const statuses: string[] = []
  const priorities: number[] = []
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

  return { ...common, statuses, priorities, epic, noEpic }
}

const VALID_ISSUE_SORT_FIELDS = new Set([
  "created_at",
  "updated_at",
  "priority",
  "status",
  "title",
])

function validateIssueListFlags(
  flags: ReturnType<typeof parseIssueListFlags>,
  config: Config,
): void {
  validateCommonListFlags(flags, config, VALID_ISSUE_SORT_FIELDS)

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
}

function filterIssues(
  issues: Issue[],
  flags: ReturnType<typeof parseIssueListFlags>,
): Issue[] {
  let filtered = filterByLabels(issues, flags.labels)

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

// --- Epic list ---

function parseEpicListFlags(args: string[]) {
  const common = parseCommonListFlags(args)
  let empty = false
  let open = false
  let closed = false

  for (const key of args) {
    switch (key) {
      case "--empty":
        empty = true
        break
      case "--open":
        open = true
        break
      case "--closed":
        closed = true
        break
    }
  }

  return { ...common, empty, open, closed }
}

const VALID_EPIC_SORT_FIELDS = new Set(["created_at", "updated_at", "title"])

function validateEpicListFlags(
  flags: ReturnType<typeof parseEpicListFlags>,
  config: Config,
): void {
  validateCommonListFlags(flags, config, VALID_EPIC_SORT_FIELDS)

  if (flags.open && flags.closed) {
    throw new MemError(
      "INPUT_ERROR",
      "--open and --closed are mutually exclusive",
    )
  }
}

function filterEpics(
  epics: Epic[],
  flags: ReturnType<typeof parseEpicListFlags>,
): Epic[] {
  return filterByLabels(epics, flags.labels)
}

function filterEpicListItems(
  items: EpicListItem[],
  flags: ReturnType<typeof parseEpicListFlags>,
): EpicListItem[] {
  let filtered = items

  if (flags.empty) {
    filtered = filtered.filter((e) => e.issue_summary.total === 0)
  }

  if (flags.open) {
    filtered = filtered.filter(
      (e) => e.issue_summary.total === 0 || !e.issue_summary.all_terminal,
    )
  }

  if (flags.closed) {
    filtered = filtered.filter(
      (e) => e.issue_summary.total > 0 && e.issue_summary.all_terminal,
    )
  }

  return filtered
}

// --- Label list ---

function collectLabelCounts(
  entities: (Issue | Epic)[],
  config: Config,
): { label: string; count: number }[] {
  const counts = new Map<string, number>()

  // If labels are configured, seed all with 0
  if (config.labels) {
    for (const label of config.labels) {
      counts.set(label, 0)
    }
  }

  for (const entity of entities) {
    if (!entity.labels) continue
    for (const l of entity.labels) {
      if (config.labels && !config.labels.includes(l.value)) continue
      counts.set(l.value, (counts.get(l.value) ?? 0) + 1)
    }
  }

  return [...counts.entries()]
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

// --- Command handlers ---

function parseLabelsListFlags(args: string[]) {
  let open = false
  let closed = false

  for (const key of args) {
    switch (key) {
      case "--open":
        open = true
        break
      case "--closed":
        closed = true
        break
    }
  }

  return { open, closed }
}

function getTerminalStatuses(config: Config): Set<string> {
  const terminal = new Set(
    config.statuses.filter((s) => s.terminal).map((s) => s.name),
  )
  if (terminal.size === 0 && config.statuses.length > 0) {
    const last = config.statuses[config.statuses.length - 1]
    if (last) terminal.add(last.name)
  }
  return terminal
}

function filterEntitiesForLabels(
  issues: Issue[],
  epics: Epic[],
  flags: ReturnType<typeof parseLabelsListFlags>,
  config: Config,
): (Issue | Epic)[] {
  if (!flags.open && !flags.closed) {
    return [...issues, ...epics]
  }

  const terminal = getTerminalStatuses(config)
  const result: (Issue | Epic)[] = []

  if (flags.open) {
    result.push(...issues.filter((i) => !terminal.has(i.status)))
    // Open epics: have non-terminal children or are empty
    for (const epic of epics) {
      const children = issues.filter((i) => i.epic_id === epic.id)
      if (
        children.length === 0 ||
        children.some((i) => !terminal.has(i.status))
      ) {
        result.push(epic)
      }
    }
  }

  if (flags.closed) {
    result.push(...issues.filter((i) => terminal.has(i.status)))
    // Closed epics: have children and all are terminal
    for (const epic of epics) {
      const children = issues.filter((i) => i.epic_id === epic.id)
      if (
        children.length > 0 &&
        children.every((i) => terminal.has(i.status))
      ) {
        result.push(epic)
      }
    }
  }

  return result
}

async function listLabels(
  cwd: string,
  config: Config,
  args: string[],
): Promise<void> {
  const flags = parseLabelsListFlags(args)

  if (flags.open && flags.closed) {
    throw new MemError(
      "INPUT_ERROR",
      "--open and --closed are mutually exclusive",
    )
  }

  const entities = await loadAll(cwd)
  const issues = findByType<Issue>(entities, "issue")
  const epics = findByType<Epic>(entities, "epic")
  const filtered = filterEntitiesForLabels(issues, epics, flags, config)
  data(collectLabelCounts(filtered, config))
}

async function listEpics(
  cwd: string,
  config: Config,
  args: string[],
): Promise<void> {
  const flags = parseEpicListFlags(args)
  validateEpicListFlags(flags, config)

  const entities = await loadAll(cwd)
  let epics = findByType<Epic>(entities, "epic")
  const issues = findByType<Issue>(entities, "issue")

  // Pre-summary filters (labels operate on raw epics)
  epics = filterEpics(epics, flags)

  // Sort raw epics (needs created_at/updated_at from Epic)
  const sortField: EpicSortField =
    flags.sort !== undefined ? (flags.sort as EpicSortField) : "created_at"
  const sortDir: SortDirection = flags.asc
    ? "asc"
    : flags.desc
      ? "desc"
      : "desc"
  epics = sortEpics(epics, sortField, sortDir)

  // Compute summaries
  let items = epics.map((epic) => {
    const childIssues = issues.filter((i) => i.epic_id === epic.id)
    return toEpicListItem(epic, childIssues, config)
  })

  // Post-summary filters (state filters operate on computed summaries)
  items = filterEpicListItems(items, flags)

  // Limit
  if (flags.limit !== undefined) {
    items = items.slice(0, flags.limit)
  }

  data(items)
}

async function listIssues(
  cwd: string,
  config: Config,
  args: string[],
): Promise<void> {
  const flags = parseIssueListFlags(args)
  validateIssueListFlags(flags, config)

  const entities = await loadAll(cwd)
  let issues = findByType<Issue>(entities, "issue")

  issues = filterIssues(issues, flags)

  const sortField: SortField =
    flags.sort !== undefined ? (flags.sort as SortField) : "created_at"
  const sortDir: SortDirection = flags.asc
    ? "asc"
    : flags.desc
      ? "desc"
      : sortField === "priority"
        ? "asc"
        : "desc"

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
      case "epics":
        await listEpics(cwd, config, args)
        break
      case "labels":
        await listLabels(cwd, config, args)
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
