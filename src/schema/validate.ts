import { MemError } from "../errors.js"
import type { Config, Entity } from "./types.js"

export function validateTitle(title: string): void {
  if (title.length === 0) {
    throw new MemError("VALIDATION_ERROR", "Title must not be empty")
  }
  if (title.length > 300) {
    throw new MemError("VALIDATION_ERROR", "Title must not exceed 300 characters")
  }
}

export function validateDescription(description: string): void {
  if (description.length > 2500) {
    throw new MemError("VALIDATION_ERROR", "Description must not exceed 2500 characters")
  }
}

export function validatePriority(priority: number): void {
  if (!Number.isInteger(priority) || priority < 0 || priority > 4) {
    throw new MemError("VALIDATION_ERROR", "Priority must be an integer between 0 and 4")
  }
}

export function validateStatus(status: string, config: Config): void {
  const valid = config.statuses.some((s) => s.name === status)
  if (!valid) {
    throw new MemError("VALIDATION_ERROR", `Unknown status: ${status}`)
  }
}

export function validateEpicRef(epicId: string, entities: Entity[]): void {
  const found = entities.find((e) => e.id === epicId && e.type === "epic")
  if (!found) {
    throw new MemError("REFERENCE_NOT_FOUND", `Epic not found: ${epicId}`)
  }
}
