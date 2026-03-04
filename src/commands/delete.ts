import { loadConfig } from "../core/config.js"
import { MemError } from "../errors.js"
import { successWithData, error } from "../output.js"
import type { Issue } from "../schema/types.js"
import { loadAll, findById, writeAll } from "../store/store.js"

async function deleteIssue(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem delete issue <id>")
  }

  const entities = await loadAll(cwd)
  const entity = findById(entities, id)

  if (entity?.type !== "issue") {
    throw new MemError("REFERENCE_NOT_FOUND", `Issue not found: ${id}`)
  }

  const remaining = entities.filter((e) => e.id !== id)

  // Clean up blocked_by and related_to references on other issues
  const unlinked: string[] = []
  const now = new Date().toISOString()

  for (const e of remaining) {
    if (e.type !== "issue") continue
    let changed = false

    if (e.blocked_by?.includes(id)) {
      e.blocked_by = e.blocked_by.filter((bid) => bid !== id)
      if (e.blocked_by.length === 0) delete (e as Partial<Issue>).blocked_by
      changed = true
    }

    if (e.related_to?.includes(id)) {
      e.related_to = e.related_to.filter((rid) => rid !== id)
      if (e.related_to.length === 0) delete (e as Partial<Issue>).related_to
      changed = true
    }

    if (changed) {
      e.updated_at = now
      unlinked.push(e.id)
    }
  }

  await writeAll(cwd, remaining)
  successWithData({ unlinked })
}

export async function del(
  cwd: string,
  subcommand: string | undefined,
  args: string[],
): Promise<void> {
  try {
    await loadConfig(cwd)

    switch (subcommand) {
      case "issue":
        await deleteIssue(cwd, args)
        break
      default:
        error("UNKNOWN_COMMAND", `Unknown delete target: ${subcommand ?? ""}`)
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
