import { loadConfig } from "../core/config.js"
import { computeIssueSummary, toListItem } from "../core/query.js"
import type { IssueListItem } from "../core/query.js"
import { MemError } from "../errors.js"
import { data, error } from "../output.js"
import type { Issue } from "../schema/types.js"
import { loadAll, findById, findByType } from "../store/store.js"

function toShowItem(issue: Issue) {
  return {
    type: issue.type,
    id: issue.id,
    title: issue.title,
    description: issue.description ?? null,
    status: issue.status,
    priority: issue.priority,
    epic_id: issue.epic_id ?? null,
    labels: issue.labels ?? [],
    notes: issue.notes ?? [],
    acceptance_criteria: issue.acceptance_criteria ?? [],
    blocked_by: issue.blocked_by ?? [],
    related_to: issue.related_to ?? [],
    created_at: issue.created_at,
    updated_at: issue.updated_at ?? null,
    closed_at: issue.closed_at ?? null,
  }
}

interface ShowIssueFlags {
  blockers: boolean
  blocking: boolean
  relations: boolean
}

function parseShowIssueFlags(args: string[]): ShowIssueFlags {
  let blockers = false
  let blocking = false
  let relations = false

  for (const arg of args) {
    switch (arg) {
      case "--blockers":
        blockers = true
        break
      case "--blocking":
        blocking = true
        break
      case "--relations":
        relations = true
        break
    }
  }

  return { blockers, blocking, relations }
}

async function showIssue(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem show issue <id>")
  }

  const flags = parseShowIssueFlags(args.slice(1))
  const entities = await loadAll(cwd)
  const entity = findById(entities, id)

  if (entity?.type !== "issue") {
    throw new MemError("REFERENCE_NOT_FOUND", `Issue not found: ${id}`)
  }

  const result: Record<string, unknown> = toShowItem(entity)

  if (flags.blockers) {
    const blockerIds = entity.blocked_by ?? []
    const blockerIssues: IssueListItem[] = []
    for (const bid of blockerIds) {
      const blocker = findById(entities, bid)
      if (blocker?.type === "issue") {
        blockerIssues.push(toListItem(blocker))
      }
    }
    result.blockers = blockerIssues
  }

  if (flags.blocking) {
    const allIssues = findByType<Issue>(entities, "issue")
    const blockingIssues = allIssues.filter(
      (i) => i.blocked_by?.includes(id) ?? false,
    )
    result.blocking = blockingIssues.map(toListItem)
  }

  if (flags.relations) {
    const relationIds = entity.related_to ?? []
    const relatedIssues: IssueListItem[] = []
    for (const rid of relationIds) {
      const related = findById(entities, rid)
      if (related?.type === "issue") {
        relatedIssues.push(toListItem(related))
      }
    }
    result.relations = relatedIssues
  }

  data(result)
}

async function showEpic(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem show epic <id>")
  }

  const config = await loadConfig(cwd)
  const entities = await loadAll(cwd)
  const entity = findById(entities, id)

  if (entity?.type !== "epic") {
    throw new MemError("REFERENCE_NOT_FOUND", `Epic not found: ${id}`)
  }

  const allIssues = findByType<Issue>(entities, "issue")
  const childIssues = allIssues.filter((i) => i.epic_id === id)
  const issueSummary = computeIssueSummary(childIssues, config)

  const flags = parseShowEpicFlags(args.slice(1))

  const result: Record<string, unknown> = {
    type: entity.type,
    id: entity.id,
    title: entity.title,
    description: entity.description ?? null,
    labels: entity.labels ?? [],
    notes: entity.notes ?? [],
    created_at: entity.created_at,
    updated_at: entity.updated_at ?? null,
    issue_summary: issueSummary,
  }

  if (flags.issues) {
    result.issues = childIssues.map(toListItem)
  }

  data(result)
}

interface ShowEpicFlags {
  issues: boolean
}

function parseShowEpicFlags(args: string[]): ShowEpicFlags {
  let issues = false
  for (const arg of args) {
    if (arg === "--issues") {
      issues = true
    }
  }
  return { issues }
}

export async function show(
  cwd: string,
  subcommand: string | undefined,
  args: string[],
): Promise<void> {
  try {
    await loadConfig(cwd)

    switch (subcommand) {
      case "issue":
        await showIssue(cwd, args)
        break
      case "epic":
        await showEpic(cwd, args)
        break
      default:
        error("UNKNOWN_COMMAND", `Unknown show target: ${subcommand ?? ""}`)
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
