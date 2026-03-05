import { loadConfig } from "../core/config.js"
import { MemError } from "../errors.js"
import { success, error } from "../output.js"
import { loadAll, findById, writeAll } from "../store/store.js"

async function removeLabel(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem remove label <id> <label-id>")
  }

  const labelId = args[1]
  if (labelId === undefined || labelId.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem remove label <id> <label-id>")
  }

  const entities = await loadAll(cwd)

  const entity = findById(entities, id)
  if (entity === undefined) {
    throw new MemError("REFERENCE_NOT_FOUND", `Entity not found: ${id}`)
  }

  const labels = entity.labels ?? []
  const idx = labels.findIndex((l) => l.id === labelId)
  if (idx === -1) {
    throw new MemError("ENTRY_NOT_FOUND", `Label ${labelId} not found on ${id}`)
  }

  labels.splice(idx, 1)
  entity.labels = labels.length > 0 ? labels : undefined
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  success()
}

async function removeAc(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem remove ac <id> <ac-id>")
  }

  const acId = args[1]
  if (acId === undefined || acId.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem remove ac <id> <ac-id>")
  }

  const entities = await loadAll(cwd)

  const entity = findById(entities, id)
  if (entity?.type !== "issue") {
    throw new MemError("REFERENCE_NOT_FOUND", `Issue not found: ${id}`)
  }

  const ac = entity.acceptance_criteria ?? []
  const idx = ac.findIndex((a) => a.id === acId)
  if (idx === -1) {
    throw new MemError(
      "ENTRY_NOT_FOUND",
      `Acceptance criterion ${acId} not found on ${id}`,
    )
  }

  ac.splice(idx, 1)
  entity.acceptance_criteria = ac.length > 0 ? ac : undefined
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  success()
}

async function removeNote(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem remove note <id> <note-id>")
  }

  const noteId = args[1]
  if (noteId === undefined || noteId.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem remove note <id> <note-id>")
  }

  const entities = await loadAll(cwd)

  const entity = findById(entities, id)
  if (entity === undefined) {
    throw new MemError("REFERENCE_NOT_FOUND", `Entity not found: ${id}`)
  }

  const notes = entity.notes ?? []
  const idx = notes.findIndex((n) => n.id === noteId)
  if (idx === -1) {
    throw new MemError("ENTRY_NOT_FOUND", `Note ${noteId} not found on ${id}`)
  }

  notes.splice(idx, 1)
  entity.notes = notes.length > 0 ? notes : undefined
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  success()
}

async function removeRelation(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError(
      "INPUT_ERROR",
      "Usage: mem remove relation <id> <target-id>",
    )
  }

  const targetId = args[1]
  if (targetId === undefined || targetId.startsWith("--")) {
    throw new MemError(
      "INPUT_ERROR",
      "Usage: mem remove relation <id> <target-id>",
    )
  }

  const entities = await loadAll(cwd)

  const entity = findById(entities, id)
  if (entity?.type !== "issue") {
    throw new MemError("REFERENCE_NOT_FOUND", `Issue not found: ${id}`)
  }

  const target = findById(entities, targetId)
  if (target?.type !== "issue") {
    throw new MemError("REFERENCE_NOT_FOUND", `Issue not found: ${targetId}`)
  }

  const relatedTo = entity.related_to ?? []
  const idx = relatedTo.indexOf(targetId)
  if (idx === -1) {
    throw new MemError(
      "ENTRY_NOT_FOUND",
      `Issue ${targetId} is not in ${id}'s related_to`,
    )
  }

  relatedTo.splice(idx, 1)
  entity.related_to = relatedTo.length > 0 ? relatedTo : undefined
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  success()
}

async function removeBlocker(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError(
      "INPUT_ERROR",
      "Usage: mem remove blocker <id> <blocker-id>",
    )
  }

  const blockerId = args[1]
  if (blockerId === undefined || blockerId.startsWith("--")) {
    throw new MemError(
      "INPUT_ERROR",
      "Usage: mem remove blocker <id> <blocker-id>",
    )
  }

  const entities = await loadAll(cwd)

  const entity = findById(entities, id)
  if (entity?.type !== "issue") {
    throw new MemError("REFERENCE_NOT_FOUND", `Issue not found: ${id}`)
  }

  const blocker = findById(entities, blockerId)
  if (blocker?.type !== "issue") {
    throw new MemError("REFERENCE_NOT_FOUND", `Issue not found: ${blockerId}`)
  }

  const blockedBy = entity.blocked_by ?? []
  const idx = blockedBy.indexOf(blockerId)
  if (idx === -1) {
    throw new MemError(
      "ENTRY_NOT_FOUND",
      `Issue ${id} is not blocked by ${blockerId}`,
    )
  }

  blockedBy.splice(idx, 1)
  entity.blocked_by = blockedBy.length > 0 ? blockedBy : undefined
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  success()
}

export async function remove(
  cwd: string,
  subcommand: string | undefined,
  args: string[],
): Promise<void> {
  try {
    await loadConfig(cwd)

    switch (subcommand) {
      case "blocker":
        await removeBlocker(cwd, args)
        break
      case "relation":
        await removeRelation(cwd, args)
        break
      case "label":
        await removeLabel(cwd, args)
        break
      case "ac":
        await removeAc(cwd, args)
        break
      case "note":
        await removeNote(cwd, args)
        break
      default:
        error("UNKNOWN_COMMAND", `Unknown remove target: ${subcommand ?? ""}`)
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
