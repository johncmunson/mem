import { z } from "zod"

export const StatusEntrySchema = z.object({
  name: z.string(),
  terminal: z.boolean().optional(),
})
export type StatusEntry = z.infer<typeof StatusEntrySchema>

export const ConfigSchema = z.object({
  default_status: z.string(),
  statuses: z.array(StatusEntrySchema),
  enforce_blockers: z.array(z.string()).optional(),
  labels: z.array(z.string()).optional(),
})
export type Config = z.infer<typeof ConfigSchema>

export const ArrayItemSchema = z.object({
  id: z.string(),
  value: z.string(),
})
export type ArrayItem = z.infer<typeof ArrayItemSchema>

export const EpicSchema = z.object({
  type: z.literal("epic"),
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  labels: z.array(ArrayItemSchema).optional(),
  notes: z.array(ArrayItemSchema).optional(),
  created_at: z.string(),
  updated_at: z.string().optional(),
})
export type Epic = z.infer<typeof EpicSchema>

export const IssueSchema = z.object({
  type: z.literal("issue"),
  id: z.string(),
  title: z.string(),
  description: z.string().optional(),
  status: z.string(),
  priority: z.number(),
  epic_id: z.string().optional(),
  acceptance_criteria: z.array(ArrayItemSchema).optional(),
  labels: z.array(ArrayItemSchema).optional(),
  notes: z.array(ArrayItemSchema).optional(),
  blocked_by: z.array(z.string()).optional(),
  related_to: z.array(z.string()).optional(),
  created_at: z.string(),
  updated_at: z.string().optional(),
  closed_at: z.string().optional(),
})
export type Issue = z.infer<typeof IssueSchema>

export const EntitySchema = z.discriminatedUnion("type", [
  EpicSchema,
  IssueSchema,
])
export type Entity = z.infer<typeof EntitySchema>
