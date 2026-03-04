import { z } from "zod"
import { MemError } from "../errors.js"
import type { Config, Entity } from "./types.js"

export const TitleSchema = z
  .string()
  .min(1, "Title must not be empty")
  .max(300, "Title must not exceed 300 characters")

export const DescriptionSchema = z
  .string()
  .max(2500, "Description must not exceed 2500 characters")

export const PrioritySchema = z
  .number()
  .int("Priority must be an integer between 0 and 4")
  .min(0, "Priority must be an integer between 0 and 4")
  .max(4, "Priority must be an integer between 0 and 4")

export function validateTitle(title: string): void {
  const result = TitleSchema.safeParse(title)
  if (!result.success) {
    throw new MemError(
      "VALIDATION_ERROR",
      result.error.issues[0]?.message ?? "Invalid title",
    )
  }
}

export function validateDescription(description: string): void {
  const result = DescriptionSchema.safeParse(description)
  if (!result.success) {
    throw new MemError(
      "VALIDATION_ERROR",
      result.error.issues[0]?.message ?? "Invalid description",
    )
  }
}

export function validatePriority(priority: number): void {
  const result = PrioritySchema.safeParse(priority)
  if (!result.success) {
    throw new MemError(
      "VALIDATION_ERROR",
      result.error.issues[0]?.message ?? "Invalid priority",
    )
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
