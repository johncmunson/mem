import { loadConfig } from "../core/config.js"
import { MemError } from "../errors.js"
import { success, error } from "../output.js"

import type { Entity } from "../schema/types.js"
import { loadAll, findById, writeAll } from "../store/store.js"

/** BFS from blockerId following blocked_by edges. Returns true if issueId is reachable. */
function wouldCreateCycle(
  entities: Entity[],
  issueId: string,
  blockerId: string,
): boolean {
  const visited = new Set<string>()
  const queue = [blockerId]

  let current: string | undefined
  while ((current = queue.shift()) !== undefined) {
    if (current === issueId) return true
    if (visited.has(current)) continue
    visited.add(current)

    const entity = findById(entities, current)
    if (entity?.type === "issue" && entity.blocked_by) {
      queue.push(...entity.blocked_by)
    }
  }

  return false
}

async function addRelation(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError(
      "INPUT_ERROR",
      "Usage: mem add relation <id> <target-id>",
    )
  }

  const targetId = args[1]
  if (targetId === undefined || targetId.startsWith("--")) {
    throw new MemError(
      "INPUT_ERROR",
      "Usage: mem add relation <id> <target-id>",
    )
  }

  if (id === targetId) {
    throw new MemError("SELF_REFERENCE", "An issue cannot be related to itself")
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

  if (entity.related_to?.includes(targetId)) {
    throw new MemError(
      "ALREADY_EXISTS",
      `Issue ${targetId} is already in ${id}'s related_to`,
    )
  }

  if (entity.blocked_by?.includes(targetId)) {
    throw new MemError(
      "MUTUAL_EXCLUSIVITY",
      `Issue ${targetId} is already in ${id}'s blocked_by`,
    )
  }

  entity.related_to ??= []
  entity.related_to.push(targetId)
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  success()
}

async function addBlocker(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError(
      "INPUT_ERROR",
      "Usage: mem add blocker <id> <blocker-id>",
    )
  }

  const blockerId = args[1]
  if (blockerId === undefined || blockerId.startsWith("--")) {
    throw new MemError(
      "INPUT_ERROR",
      "Usage: mem add blocker <id> <blocker-id>",
    )
  }

  if (id === blockerId) {
    throw new MemError("SELF_REFERENCE", "An issue cannot block itself")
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

  if (entity.blocked_by?.includes(blockerId)) {
    throw new MemError(
      "ALREADY_EXISTS",
      `Issue ${id} is already blocked by ${blockerId}`,
    )
  }

  if (entity.related_to?.includes(blockerId)) {
    throw new MemError(
      "MUTUAL_EXCLUSIVITY",
      `Issue ${blockerId} is already in ${id}'s related_to`,
    )
  }

  if (wouldCreateCycle(entities, id, blockerId)) {
    throw new MemError(
      "CYCLE_DETECTED",
      `Adding blocker ${blockerId} to ${id} would create a cycle`,
    )
  }

  entity.blocked_by ??= []
  entity.blocked_by.push(blockerId)
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  success()
}

export async function add(
  cwd: string,
  subcommand: string | undefined,
  args: string[],
): Promise<void> {
  try {
    await loadConfig(cwd)

    switch (subcommand) {
      case "blocker":
        await addBlocker(cwd, args)
        break
      case "relation":
        await addRelation(cwd, args)
        break
      default:
        error("UNKNOWN_COMMAND", `Unknown add target: ${subcommand ?? ""}`)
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
