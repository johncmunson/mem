export interface StatusEntry {
  name: string
  terminal?: boolean
}

export interface Config {
  default_status: string
  statuses: StatusEntry[]
  enforce_blockers?: string[]
  labels?: string[]
}

export interface ArrayItem {
  id: string
  value: string
}

export interface Epic {
  type: "epic"
  id: string
  title: string
  description?: string
  labels?: ArrayItem[]
  notes?: ArrayItem[]
  created_at: string
  updated_at?: string
}

export interface Issue {
  type: "issue"
  id: string
  title: string
  description?: string
  status: string
  priority: number
  epic_id?: string
  acceptance_criteria?: ArrayItem[]
  labels?: ArrayItem[]
  notes?: ArrayItem[]
  blocked_by?: string[]
  related_to?: string[]
  created_at: string
  updated_at?: string
  closed_at?: string
}

export type Entity = Epic | Issue
