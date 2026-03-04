import { loadConfig } from "../core/config.js"
import { MemError } from "../errors.js"
import { data, error } from "../output.js"
import { generateId } from "../schema/id.js"
import type { Config, Entity, Epic, Issue } from "../schema/types.js"
import {
  validateDescription,
  validateEpicRef,
  validatePriority,
  validateStatus,
  validateTitle,
} from "../schema/validate.js"
import { loadAll, findByType, append } from "../store/store.js"

const EPIC_ALLOWED_FIELDS = new Set(["title", "description"])

function parseFlags(args: string[]): Map<string, string> {
  const flags = new Map<string, string>()
  for (let i = 0; i < args.length; i++) {
    const key = args[i]
    if (key?.startsWith("--") && i + 1 < args.length) {
      const value = args[i + 1]
      if (value !== undefined) {
        flags.set(key.slice(2), value)
      }
      i++
    }
  }
  return flags
}

function parseEpicInput(args: string[]): { title: string; description?: string } {
  const flags = parseFlags(args)
  const jsonStr = flags.get("json")

  if (jsonStr !== undefined) {
    // Mutual exclusivity: --json cannot be combined with other flags
    if (flags.size > 1) {
      throw new MemError("INPUT_ERROR", "--json cannot be combined with other flags")
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(jsonStr)
    } catch {
      throw new MemError("INPUT_ERROR", "Invalid JSON provided to --json")
    }

    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new MemError("INPUT_ERROR", "JSON must be an object")
    }

    const obj = parsed as Record<string, unknown>

    // Reject unknown fields
    for (const key of Object.keys(obj)) {
      if (!EPIC_ALLOWED_FIELDS.has(key)) {
        throw new MemError("INPUT_ERROR", `Unknown field in JSON: ${key}`)
      }
    }

    if (typeof obj.title !== "string") {
      throw new MemError("VALIDATION_ERROR", "Title is required and must be a string")
    }

    const result: { title: string; description?: string } = { title: obj.title }
    if (obj.description !== undefined) {
      if (typeof obj.description !== "string") {
        throw new MemError("VALIDATION_ERROR", "Description must be a string")
      }
      result.description = obj.description
    }
    return result
  }

  const title = flags.get("title")
  if (title === undefined) {
    throw new MemError("INPUT_ERROR", "Missing required flag: --title")
  }

  const result: { title: string; description?: string } = { title }
  const description = flags.get("description")
  if (description !== undefined) {
    result.description = description
  }
  return result
}

async function createEpic(
  cwd: string,
  _config: Config,
  args: string[],
): Promise<void> {
  const input = parseEpicInput(args)

  validateTitle(input.title)
  if (input.description !== undefined) {
    validateDescription(input.description)
  }

  const entities = await loadAll(cwd)
  const epics = findByType<Epic>(entities, "epic")

  if (epics.some((e) => e.title === input.title)) {
    throw new MemError("DUPLICATE_TITLE", `An epic with title "${input.title}" already exists`)
  }

  const existingIds = new Set(epics.map((e) => e.id))
  const id = generateId("ep", existingIds)

  const epic: Entity = {
    type: "epic",
    id,
    title: input.title,
    ...(input.description !== undefined && { description: input.description }),
    created_at: new Date().toISOString(),
  }

  await append(cwd, epic)
  data({ id })
}

interface IssueInput {
  title: string
  description?: string
  priority?: number
  status?: string
  epic_id?: string
}

const ISSUE_ALLOWED_FIELDS = new Set([
  "title",
  "description",
  "priority",
  "status",
  "epic_id",
])

function parseIssueInput(args: string[]): IssueInput {
  const flags = parseFlags(args)
  const jsonStr = flags.get("json")

  if (jsonStr !== undefined) {
    if (flags.size > 1) {
      throw new MemError("INPUT_ERROR", "--json cannot be combined with other flags")
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(jsonStr)
    } catch {
      throw new MemError("INPUT_ERROR", "Invalid JSON provided to --json")
    }

    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      throw new MemError("INPUT_ERROR", "JSON must be an object")
    }

    const obj = parsed as Record<string, unknown>

    for (const key of Object.keys(obj)) {
      if (!ISSUE_ALLOWED_FIELDS.has(key)) {
        throw new MemError("INPUT_ERROR", `Unknown field in JSON: ${key}`)
      }
    }

    if (typeof obj.title !== "string") {
      throw new MemError("VALIDATION_ERROR", "Title is required and must be a string")
    }

    const result: IssueInput = { title: obj.title }

    if (obj.description !== undefined) {
      if (typeof obj.description !== "string") {
        throw new MemError("VALIDATION_ERROR", "Description must be a string")
      }
      result.description = obj.description
    }
    if (obj.priority !== undefined) {
      if (typeof obj.priority !== "number") {
        throw new MemError("VALIDATION_ERROR", "Priority must be a number")
      }
      result.priority = obj.priority
    }
    if (obj.status !== undefined) {
      if (typeof obj.status !== "string") {
        throw new MemError("VALIDATION_ERROR", "Status must be a string")
      }
      result.status = obj.status
    }
    if (obj.epic_id !== undefined) {
      if (typeof obj.epic_id !== "string") {
        throw new MemError("VALIDATION_ERROR", "epic_id must be a string")
      }
      result.epic_id = obj.epic_id
    }

    return result
  }

  const title = flags.get("title")
  if (title === undefined) {
    throw new MemError("INPUT_ERROR", "Missing required flag: --title")
  }

  const result: IssueInput = { title }

  const description = flags.get("description")
  if (description !== undefined) result.description = description

  const priorityStr = flags.get("priority")
  if (priorityStr !== undefined) {
    const p = Number(priorityStr)
    if (!Number.isFinite(p)) {
      throw new MemError("VALIDATION_ERROR", "Priority must be a number")
    }
    result.priority = p
  }

  const status = flags.get("status")
  if (status !== undefined) result.status = status

  const epic = flags.get("epic")
  if (epic !== undefined) result.epic_id = epic

  return result
}

async function createIssue(
  cwd: string,
  config: Config,
  args: string[],
): Promise<void> {
  const input = parseIssueInput(args)

  validateTitle(input.title)
  if (input.description !== undefined) validateDescription(input.description)

  const priority = input.priority ?? 4
  validatePriority(priority)

  const status = input.status ?? config.default_status
  validateStatus(status, config)

  const entities = await loadAll(cwd)

  if (input.epic_id !== undefined) {
    validateEpicRef(input.epic_id, entities)
  }

  // Duplicate title check — scoped by epic
  const issues = findByType<Issue>(entities, "issue")
  const sameScope = issues.filter((i) => i.epic_id === input.epic_id)
  if (sameScope.some((i) => i.title === input.title)) {
    throw new MemError(
      "DUPLICATE_TITLE",
      `An issue with title "${input.title}" already exists in this scope`,
    )
  }

  const existingIds = new Set(issues.map((i) => i.id))
  const id = generateId("is", existingIds)

  const issue: Entity = {
    type: "issue",
    id,
    title: input.title,
    ...(input.description !== undefined && { description: input.description }),
    status,
    priority,
    ...(input.epic_id !== undefined && { epic_id: input.epic_id }),
    created_at: new Date().toISOString(),
  }

  await append(cwd, issue)
  data({ id })
}

export async function create(
  cwd: string,
  subcommand: string | undefined,
  args: string[],
): Promise<void> {
  try {
    const config = await loadConfig(cwd)

    switch (subcommand) {
      case "epic":
        await createEpic(cwd, config, args)
        break
      case "issue":
        await createIssue(cwd, config, args)
        break
      default:
        error("UNKNOWN_COMMAND", `Unknown create target: ${subcommand ?? ""}`)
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
