import { loadConfig } from "../core/config.js"
import { MemError } from "../errors.js"
import { success, error } from "../output.js"
import { loadAll, findById, writeAll } from "../store/store.js"

async function linkIssues(cwd: string, args: string[]): Promise<void> {
  const idA = args[0]
  if (idA === undefined || idA.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem link <id-a> <id-b>")
  }

  const idB = args[1]
  if (idB === undefined || idB.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem link <id-a> <id-b>")
  }

  if (idA === idB) {
    throw new MemError("SELF_REFERENCE", "An issue cannot link to itself")
  }

  const entities = await loadAll(cwd)

  const entityA = findById(entities, idA)
  if (entityA?.type !== "issue") {
    throw new MemError("REFERENCE_NOT_FOUND", `Issue not found: ${idA}`)
  }

  const entityB = findById(entities, idB)
  if (entityB?.type !== "issue") {
    throw new MemError("REFERENCE_NOT_FOUND", `Issue not found: ${idB}`)
  }

  // Primary direction must be new
  if (entityA.related_to?.includes(idB)) {
    throw new MemError(
      "ALREADY_EXISTS",
      `Issue ${idB} is already in ${idA}'s related_to`,
    )
  }

  // Mutual exclusivity in both directions
  if (entityA.blocked_by?.includes(idB)) {
    throw new MemError(
      "MUTUAL_EXCLUSIVITY",
      `Issue ${idB} is already in ${idA}'s blocked_by`,
    )
  }

  if (entityB.blocked_by?.includes(idA)) {
    throw new MemError(
      "MUTUAL_EXCLUSIVITY",
      `Issue ${idA} is already in ${idB}'s blocked_by`,
    )
  }

  const now = new Date().toISOString()

  // Write primary direction
  entityA.related_to ??= []
  entityA.related_to.push(idB)
  entityA.updated_at = now

  // Write reverse direction (skip if already exists)
  if (!entityB.related_to?.includes(idA)) {
    entityB.related_to ??= []
    entityB.related_to.push(idA)
    entityB.updated_at = now
  }

  await writeAll(cwd, entities)
  success()
}

async function unlinkIssues(cwd: string, args: string[]): Promise<void> {
  const idA = args[0]
  if (idA === undefined || idA.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem unlink <id-a> <id-b>")
  }

  const idB = args[1]
  if (idB === undefined || idB.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem unlink <id-a> <id-b>")
  }

  const entities = await loadAll(cwd)

  const entityA = findById(entities, idA)
  if (entityA?.type !== "issue") {
    throw new MemError("REFERENCE_NOT_FOUND", `Issue not found: ${idA}`)
  }

  const entityB = findById(entities, idB)
  if (entityB?.type !== "issue") {
    throw new MemError("REFERENCE_NOT_FOUND", `Issue not found: ${idB}`)
  }

  // Primary direction must exist
  const relatedA = entityA.related_to ?? []
  const idxA = relatedA.indexOf(idB)
  if (idxA === -1) {
    throw new MemError(
      "ENTRY_NOT_FOUND",
      `Issue ${idB} is not in ${idA}'s related_to`,
    )
  }

  const now = new Date().toISOString()

  // Remove primary direction
  relatedA.splice(idxA, 1)
  entityA.related_to = relatedA.length > 0 ? relatedA : undefined
  entityA.updated_at = now

  // Remove reverse direction (skip if not present)
  const relatedB = entityB.related_to ?? []
  const idxB = relatedB.indexOf(idA)
  if (idxB !== -1) {
    relatedB.splice(idxB, 1)
    entityB.related_to = relatedB.length > 0 ? relatedB : undefined
    entityB.updated_at = now
  }

  await writeAll(cwd, entities)
  success()
}

export async function link(cwd: string, args: string[]): Promise<void> {
  try {
    await loadConfig(cwd)
    await linkIssues(cwd, args)
  } catch (err) {
    if (err instanceof MemError) {
      error(err.code, err.message)
      process.exitCode = 1
    } else {
      throw err
    }
  }
}

export async function unlink(cwd: string, args: string[]): Promise<void> {
  try {
    await loadConfig(cwd)
    await unlinkIssues(cwd, args)
  } catch (err) {
    if (err instanceof MemError) {
      error(err.code, err.message)
      process.exitCode = 1
    } else {
      throw err
    }
  }
}
