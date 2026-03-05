import { loadConfig } from "../core/config.js"
import { MemError } from "../errors.js"
import { data, success, error } from "../output.js"
import { generateId } from "../schema/id.js"

import type { Config, Entity } from "../schema/types.js"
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

async function addLabel(
  cwd: string,
  config: Config,
  args: string[],
): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem add label <id> <label>")
  }

  const label = args[1]
  if (label === undefined || label.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem add label <id> <label>")
  }

  // Validate label format
  if (label !== label.toLowerCase()) {
    throw new MemError("VALIDATION_ERROR", "Label must be lowercase")
  }
  if (/\s/.test(label)) {
    throw new MemError("VALIDATION_ERROR", "Label must not contain spaces")
  }
  if (label.length > 50) {
    throw new MemError(
      "VALIDATION_ERROR",
      "Label must not exceed 50 characters",
    )
  }

  // Check against configured labels
  if (config.labels && !config.labels.includes(label)) {
    throw new MemError(
      "LABEL_NOT_ALLOWED",
      `Label not in configured list: ${label}`,
    )
  }

  const entities = await loadAll(cwd)

  const entity = findById(entities, id)
  if (entity === undefined) {
    throw new MemError("REFERENCE_NOT_FOUND", `Entity not found: ${id}`)
  }

  const labels = entity.labels ?? []

  // Duplicate check
  if (labels.some((l) => l.value === label)) {
    throw new MemError(
      "DUPLICATE_LABEL",
      `Label "${label}" already exists on ${id}`,
    )
  }

  // Limit check
  if (labels.length >= 10) {
    throw new MemError(
      "LIMIT_EXCEEDED",
      "Maximum of 10 labels per entity reached",
    )
  }

  // Generate ID
  const existingIds = new Set(
    entities.flatMap((e) => (e.labels ?? []).map((l) => l.id)),
  )
  const labelId = generateId("lb", existingIds)

  labels.push({ id: labelId, value: label })
  labels.sort((a, b) => a.value.localeCompare(b.value))
  entity.labels = labels
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  data({ label_id: labelId })
}

async function addAc(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem add ac <id> <text>")
  }

  const text = args[1]
  if (text === undefined || text.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem add ac <id> <text>")
  }

  if (text.length > 300) {
    throw new MemError(
      "VALIDATION_ERROR",
      "Acceptance criterion must not exceed 300 characters",
    )
  }

  const entities = await loadAll(cwd)

  const entity = findById(entities, id)
  if (entity?.type !== "issue") {
    throw new MemError("REFERENCE_NOT_FOUND", `Issue not found: ${id}`)
  }

  const ac = entity.acceptance_criteria ?? []

  if (ac.length >= 15) {
    throw new MemError(
      "LIMIT_EXCEEDED",
      "Maximum of 15 acceptance criteria per issue reached",
    )
  }

  const existingIds = new Set(
    entities.flatMap((e) =>
      e.type === "issue" ? (e.acceptance_criteria ?? []).map((a) => a.id) : [],
    ),
  )
  const acId = generateId("ac", existingIds)

  ac.push({ id: acId, value: text })
  entity.acceptance_criteria = ac
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  data({ ac_id: acId })
}

async function addNote(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem add note <id> <text>")
  }

  const text = args[1]
  if (text === undefined || text.startsWith("--")) {
    throw new MemError("INPUT_ERROR", "Usage: mem add note <id> <text>")
  }

  if (text.length > 500) {
    throw new MemError(
      "VALIDATION_ERROR",
      "Note must not exceed 500 characters",
    )
  }

  const entities = await loadAll(cwd)

  const entity = findById(entities, id)
  if (entity === undefined) {
    throw new MemError("REFERENCE_NOT_FOUND", `Entity not found: ${id}`)
  }

  const notes = entity.notes ?? []

  if (notes.length >= 30) {
    throw new MemError(
      "LIMIT_EXCEEDED",
      "Maximum of 30 notes per entity reached",
    )
  }

  const existingIds = new Set(
    entities.flatMap((e) => (e.notes ?? []).map((n) => n.id)),
  )
  const noteId = generateId("nt", existingIds)

  notes.push({ id: noteId, value: text })
  entity.notes = notes
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  data({ note_id: noteId })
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
    const config = await loadConfig(cwd)

    switch (subcommand) {
      case "blocker":
        await addBlocker(cwd, args)
        break
      case "relation":
        await addRelation(cwd, args)
        break
      case "label":
        await addLabel(cwd, config, args)
        break
      case "ac":
        await addAc(cwd, args)
        break
      case "note":
        await addNote(cwd, args)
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
