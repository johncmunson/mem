import { loadConfig } from "../core/config.js"
import { MemError } from "../errors.js"
import { success, error } from "../output.js"
import type { Issue } from "../schema/types.js"
import { loadAll, findById, findByType, writeAll } from "../store/store.js"

export async function move(cwd: string, args: string[]): Promise<void> {
  try {
    await loadConfig(cwd)

    const id = args[0]
    if (id === undefined || id.startsWith("--")) {
      throw new MemError(
        "INPUT_ERROR",
        "Usage: mem move <id> <epic-id|--unset>",
      )
    }

    const target = args[1]
    if (target === undefined) {
      throw new MemError(
        "INPUT_ERROR",
        "Usage: mem move <id> <epic-id|--unset>",
      )
    }

    const entities = await loadAll(cwd)
    const entity = findById(entities, id)

    if (entity === undefined) {
      throw new MemError("REFERENCE_NOT_FOUND", `Entity not found: ${id}`)
    }

    if (entity.type !== "issue") {
      throw new MemError(
        "VALIDATION_ERROR",
        "Only issues can be moved to an epic",
      )
    }

    const issue = entity

    let newEpicId: string | undefined

    if (target === "--unset") {
      if (issue.epic_id === undefined) {
        throw new MemError("NO_CHANGE", "Issue is already standalone")
      }
      newEpicId = undefined
    } else {
      // Mutual exclusivity: --unset cannot appear alongside an epic-id
      if (args.includes("--unset")) {
        throw new MemError(
          "INPUT_ERROR",
          "--unset and <epic-id> are mutually exclusive",
        )
      }

      const epic = findById(entities, target)
      if (epic?.type !== "epic") {
        throw new MemError("REFERENCE_NOT_FOUND", `Epic not found: ${target}`)
      }

      if (issue.epic_id === target) {
        throw new MemError("NO_CHANGE", `Issue is already in epic: ${target}`)
      }

      newEpicId = target
    }

    // Duplicate title check in target scope
    const issues = findByType<Issue>(entities, "issue")
    const sameScope = issues.filter(
      (i) => i.id !== id && i.epic_id === newEpicId,
    )
    if (sameScope.some((i) => i.title === issue.title)) {
      throw new MemError(
        "DUPLICATE_TITLE",
        `An issue with title "${issue.title}" already exists in this scope`,
      )
    }

    if (newEpicId === undefined) {
      delete issue.epic_id
    } else {
      issue.epic_id = newEpicId
    }

    issue.updated_at = new Date().toISOString()
    await writeAll(cwd, entities)
    success()
  } catch (err) {
    if (err instanceof MemError) {
      error(err.code, err.message)
      process.exitCode = 1
    } else {
      throw err
    }
  }
}
