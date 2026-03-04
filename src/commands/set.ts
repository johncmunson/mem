import { loadConfig } from "../core/config.js"
import { getTerminalStatuses } from "../core/query.js"
import { MemError } from "../errors.js"
import { success, error } from "../output.js"
import {
  validateTitle,
  validateDescription,
  validateStatus,
  validatePriority,
} from "../schema/validate.js"
import type { Epic, Issue } from "../schema/types.js"
import { loadAll, findById, findByType, writeAll } from "../store/store.js"

async function setTitle(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem set title <id> <title>")
  }

  const title = args[1]
  if (title === undefined || title.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem set title <id> <title>")
  }

  validateTitle(title)

  const entities = await loadAll(cwd)
  const entity = findById(entities, id)

  if (entity === undefined) {
    throw new MemError("REFERENCE_NOT_FOUND", `Entity not found: ${id}`)
  }

  // Duplicate title check
  if (entity.type === "epic") {
    const epics = findByType<Epic>(entities, "epic")
    if (epics.some((e) => e.id !== id && e.title === title)) {
      throw new MemError(
        "DUPLICATE_TITLE",
        `An epic with title "${title}" already exists`,
      )
    }
  } else {
    const issues = findByType<Issue>(entities, "issue")
    const sameScope = issues.filter(
      (i) => i.id !== id && i.epic_id === entity.epic_id,
    )
    if (sameScope.some((i) => i.title === title)) {
      throw new MemError(
        "DUPLICATE_TITLE",
        `An issue with title "${title}" already exists in this scope`,
      )
    }
  }

  entity.title = title
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  success()
}

async function setDescription(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError(
      "INPUT_ERROR",
      "Usage: mem set description <id> <description>",
    )
  }

  const description = args[1]
  if (description === undefined || description.startsWith("--")) {
    throw new MemError(
      "INPUT_ERROR",
      "Usage: mem set description <id> <description>",
    )
  }

  validateDescription(description)

  const entities = await loadAll(cwd)
  const entity = findById(entities, id)

  if (entity === undefined) {
    throw new MemError("REFERENCE_NOT_FOUND", `Entity not found: ${id}`)
  }

  entity.description = description
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  success()
}

async function setStatus(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem set status <id> <status>")
  }

  const statusArg = args[1]
  if (statusArg === undefined || statusArg.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem set status <id> <status>")
  }

  const config = await loadConfig(cwd)
  validateStatus(statusArg, config)

  const entities = await loadAll(cwd)
  const entity = findById(entities, id)

  if (entity === undefined) {
    throw new MemError("REFERENCE_NOT_FOUND", `Entity not found: ${id}`)
  }

  if (entity.type !== "issue") {
    throw new MemError("VALIDATION_ERROR", "Status can only be set on issues")
  }

  if (entity.status === statusArg) {
    throw new MemError("NO_CHANGE", `Issue is already in status: ${statusArg}`)
  }

  // Blocker enforcement
  const enforced = config.enforce_blockers ?? []
  if (enforced.includes(statusArg) && entity.blocked_by?.length) {
    const terminal = getTerminalStatuses(config)
    const unresolved = entity.blocked_by.filter((blockerId) => {
      const blocker = findById(entities, blockerId)
      return blocker?.type === "issue" && !terminal.has(blocker.status)
    })
    if (unresolved.length > 0) {
      throw new MemError(
        "BLOCKED",
        `Issue has unresolved blockers: ${unresolved.join(", ")}`,
      )
    }
  }

  const terminal = getTerminalStatuses(config)
  const now = new Date().toISOString()
  const oldStatus = entity.status

  entity.status = statusArg
  entity.updated_at = now

  if (terminal.has(statusArg)) {
    entity.closed_at = now
  } else if (terminal.has(oldStatus)) {
    delete entity.closed_at
  }

  await writeAll(cwd, entities)
  success()
}

async function setPriority(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem set priority <id> <priority>")
  }

  const priorityArg = args[1]
  if (priorityArg === undefined || priorityArg.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem set priority <id> <priority>")
  }

  const priority = Number(priorityArg)
  if (Number.isNaN(priority)) {
    throw new MemError(
      "VALIDATION_ERROR",
      "Priority must be an integer between 0 and 4",
    )
  }

  validatePriority(priority)

  const entities = await loadAll(cwd)
  const entity = findById(entities, id)

  if (entity === undefined) {
    throw new MemError("REFERENCE_NOT_FOUND", `Entity not found: ${id}`)
  }

  if (entity.type !== "issue") {
    throw new MemError("VALIDATION_ERROR", "Priority can only be set on issues")
  }

  entity.priority = priority
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  success()
}

export async function set(
  cwd: string,
  subcommand: string | undefined,
  args: string[],
): Promise<void> {
  try {
    await loadConfig(cwd)

    switch (subcommand) {
      case "title":
        await setTitle(cwd, args)
        break
      case "description":
        await setDescription(cwd, args)
        break
      case "status":
        await setStatus(cwd, args)
        break
      case "priority":
        await setPriority(cwd, args)
        break
      default:
        error("UNKNOWN_COMMAND", `Unknown set field: ${subcommand ?? ""}`)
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
