import type { Config, Epic, Issue } from "../schema/types.js"

export function getTerminalStatuses(config: Config): Set<string> {
  const terminal = new Set(
    config.statuses.filter((s) => s.terminal).map((s) => s.name),
  )
  if (terminal.size === 0 && config.statuses.length > 0) {
    const last = config.statuses[config.statuses.length - 1]
    if (last) terminal.add(last.name)
  }
  return terminal
}

export interface IssueListItem {
  id: string
  title: string
  description: string | null
  epic_id: string | null
  status: string
  priority: number
  counts: {
    labels: number
    notes: number
    acceptance_criteria: number
  }
}

export function toListItem(issue: Issue): IssueListItem {
  return {
    id: issue.id,
    title: issue.title,
    description: issue.description ?? null,
    epic_id: issue.epic_id ?? null,
    status: issue.status,
    priority: issue.priority,
    counts: {
      labels: issue.labels?.length ?? 0,
      notes: issue.notes?.length ?? 0,
      acceptance_criteria: issue.acceptance_criteria?.length ?? 0,
    },
  }
}

export type SortField =
  | "created_at"
  | "updated_at"
  | "priority"
  | "status"
  | "title"
export type SortDirection = "asc" | "desc"

export interface IssueSummary {
  total: number
  by_status: Record<string, number>
  all_terminal: boolean
}

export interface EpicListItem {
  id: string
  title: string
  description: string | null
  issue_summary: IssueSummary
}

export function computeIssueSummary(
  issues: Issue[],
  config: Config,
): IssueSummary {
  const by_status: Record<string, number> = {}
  for (const issue of issues) {
    by_status[issue.status] = (by_status[issue.status] ?? 0) + 1
  }

  const terminal = getTerminalStatuses(config)
  const all_terminal =
    issues.length === 0 || issues.every((i) => terminal.has(i.status))

  return { total: issues.length, by_status, all_terminal }
}

export function toEpicListItem(
  epic: Epic,
  childIssues: Issue[],
  config: Config,
): EpicListItem {
  return {
    id: epic.id,
    title: epic.title,
    description: epic.description ?? null,
    issue_summary: computeIssueSummary(childIssues, config),
  }
}

export type EpicSortField = "created_at" | "updated_at" | "title"

export function sortEpics(
  epics: Epic[],
  field: EpicSortField,
  direction: SortDirection,
): Epic[] {
  const sorted = [...epics]
  const dir = direction === "asc" ? 1 : -1

  sorted.sort((a, b) => {
    let cmp: number
    switch (field) {
      case "created_at":
        cmp = a.created_at.localeCompare(b.created_at)
        break
      case "updated_at": {
        const aVal = a.updated_at ?? ""
        const bVal = b.updated_at ?? ""
        cmp = aVal.localeCompare(bVal)
        break
      }
      case "title":
        cmp = a.title.localeCompare(b.title)
        break
    }
    return cmp * dir
  })

  return sorted
}

export function sortIssues(
  issues: Issue[],
  field: SortField,
  direction: SortDirection,
  config: Config,
): Issue[] {
  const sorted = [...issues]
  const dir = direction === "asc" ? 1 : -1

  sorted.sort((a, b) => {
    let cmp: number
    switch (field) {
      case "created_at":
        cmp = a.created_at.localeCompare(b.created_at)
        break
      case "updated_at": {
        const aVal = a.updated_at ?? ""
        const bVal = b.updated_at ?? ""
        cmp = aVal.localeCompare(bVal)
        break
      }
      case "priority":
        cmp = a.priority - b.priority
        break
      case "status": {
        const statusOrder = new Map(config.statuses.map((s, i) => [s.name, i]))
        cmp =
          (statusOrder.get(a.status) ?? 0) - (statusOrder.get(b.status) ?? 0)
        break
      }
      case "title":
        cmp = a.title.localeCompare(b.title)
        break
    }
    return cmp * dir
  })

  return sorted
}
