import { loadConfig } from "../core/config.js"
import { MemError } from "../errors.js"
import { successWithData, error } from "../output.js"
import type { Entity, Issue } from "../schema/types.js"
import { loadAll, findById, writeAll } from "../store/store.js"

/** Remove blocked_by / related_to refs to any ID in `deletedIds` and return the IDs of issues that were modified. */
function unlinkReferences(
  remaining: Entity[],
  deletedIds: Set<string>,
): string[] {
  const unlinked: string[] = []
  const now = new Date().toISOString()

  for (const e of remaining) {
    if (e.type !== "issue") continue
    let changed = false

    if (e.blocked_by?.some((bid) => deletedIds.has(bid))) {
      e.blocked_by = e.blocked_by.filter((bid) => !deletedIds.has(bid))
      if (e.blocked_by.length === 0) delete (e as Partial<Issue>).blocked_by
      changed = true
    }

    if (e.related_to?.some((rid) => deletedIds.has(rid))) {
      e.related_to = e.related_to.filter((rid) => !deletedIds.has(rid))
      if (e.related_to.length === 0) delete (e as Partial<Issue>).related_to
      changed = true
    }

    if (changed) {
      e.updated_at = now
      unlinked.push(e.id)
    }
  }

  return unlinked
}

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
  const unlinked = unlinkReferences(remaining, new Set([id]))

  await writeAll(cwd, remaining)
  successWithData({ unlinked })
}

async function deleteEpic(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem delete epic <id>")
  }

  const entities = await loadAll(cwd)
  const entity = findById(entities, id)

  if (entity?.type !== "epic") {
    throw new MemError("REFERENCE_NOT_FOUND", `Epic not found: ${id}`)
  }

  // Find child issues belonging to this epic
  const childIds = new Set(
    entities
      .filter((e) => e.type === "issue" && e.epic_id === id)
      .map((e) => e.id),
  )

  // Remove the epic and all its child issues
  const deletedIds = new Set([id, ...childIds])
  const remaining = entities.filter((e) => !deletedIds.has(e.id))
  const unlinked = unlinkReferences(remaining, childIds)

  await writeAll(cwd, remaining)
  successWithData({ deleted_issues: [...childIds], unlinked })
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
      case "epic":
        await deleteEpic(cwd, args)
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
