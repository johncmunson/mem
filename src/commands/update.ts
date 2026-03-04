import { loadConfig } from "../core/config.js"
import { MemError } from "../errors.js"
import { success, error } from "../output.js"
import { loadAll, findById, writeAll } from "../store/store.js"

async function updateAc(cwd: string, args: string[]): Promise<void> {
  const id = args[0]
  if (id === undefined || id.startsWith("--")) {
    throw new MemError(
      "INPUT_ERROR",
      "Usage: mem update ac <id> <ac-id> <new-text>",
    )
  }

  const acId = args[1]
  if (acId === undefined || acId.startsWith("--")) {
    throw new MemError(
      "INPUT_ERROR",
      "Usage: mem update ac <id> <ac-id> <new-text>",
    )
  }

  const newText = args[2]
  if (newText === undefined || newText.startsWith("--")) {
    throw new MemError(
      "INPUT_ERROR",
      "Usage: mem update ac <id> <ac-id> <new-text>",
    )
  }

  if (newText.length > 300) {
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

  const ac = (entity.acceptance_criteria ?? []).find((a) => a.id === acId)
  if (ac === undefined) {
    throw new MemError(
      "ENTRY_NOT_FOUND",
      `Acceptance criterion ${acId} not found on ${id}`,
    )
  }

  if (ac.value === newText) {
    throw new MemError("NO_CHANGE", "New text is identical to current text")
  }

  ac.value = newText
  entity.updated_at = new Date().toISOString()

  await writeAll(cwd, entities)
  success()
}

export async function update(
  cwd: string,
  subcommand: string | undefined,
  args: string[],
): Promise<void> {
  try {
    await loadConfig(cwd)

    switch (subcommand) {
      case "ac":
        await updateAc(cwd, args)
        break
      default:
        error("UNKNOWN_COMMAND", `Unknown update target: ${subcommand ?? ""}`)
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
