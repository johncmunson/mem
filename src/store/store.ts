import { join } from "node:path"
import { MemError } from "../errors.js"
import { EntitySchema } from "../schema/types.js"
import type { Entity } from "../schema/types.js"
import { readLines, appendLine, writeLines } from "./jsonl.js"

export async function loadAll(cwd: string): Promise<Entity[]> {
  const path = join(cwd, ".mem", "issues.jsonl")
  let lines: unknown[]
  try {
    lines = await readLines(path)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new MemError(
        "NOT_INITIALIZED",
        ".mem/ not found; run mem init first",
      )
    }
    throw err
  }

  return lines.map((line, index) => {
    const result = EntitySchema.safeParse(line)
    if (!result.success) {
      throw new MemError(
        "VALIDATION_ERROR",
        `Invalid entity at line ${String(index + 1)}: ${result.error.issues[0]?.message ?? "unknown error"}`,
      )
    }
    return result.data
  })
}

export function findByType<T extends Entity>(
  entities: Entity[],
  type: T["type"],
): T[] {
  return entities.filter((e) => e.type === type) as T[]
}

export function findById(entities: Entity[], id: string): Entity | undefined {
  return entities.find((e) => e.id === id)
}

export async function append(cwd: string, entity: Entity): Promise<void> {
  const path = join(cwd, ".mem", "issues.jsonl")
  await appendLine(path, entity)
}

export async function writeAll(cwd: string, entities: Entity[]): Promise<void> {
  const path = join(cwd, ".mem", "issues.jsonl")
  await writeLines(path, entities)
}
