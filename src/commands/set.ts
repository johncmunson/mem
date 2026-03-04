import { loadConfig } from "../core/config.js"
import { MemError } from "../errors.js"
import { success, error } from "../output.js"
import { validateTitle, validateDescription } from "../schema/validate.js"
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
