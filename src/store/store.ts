import { join } from "node:path"
import { MemError } from "../errors.js"
import type { Entity } from "../schema/types.js"
import { readLines, appendLine } from "./jsonl.js"

export async function loadAll(cwd: string): Promise<Entity[]> {
  const path = join(cwd, ".mem", "issues.jsonl")
  try {
    return (await readLines(path)) as Entity[]
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      throw new MemError("NOT_INITIALIZED", ".mem/ not found; run mem init first")
    }
    throw err
  }
}

export function findByType<T extends Entity>(
  entities: Entity[],
  type: T["type"],
): T[] {
  return entities.filter((e) => e.type === type) as T[]
}

export function findById(
  entities: Entity[],
  id: string,
): Entity | undefined {
  return entities.find((e) => e.id === id)
}

export async function append(cwd: string, entity: Entity): Promise<void> {
  const path = join(cwd, ".mem", "issues.jsonl")
  await appendLine(path, entity)
}
