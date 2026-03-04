import { describe, it, expect } from "vitest"
import {
  getTerminalStatuses,
  toListItem,
  sortIssues,
  computeIssueSummary,
  toEpicListItem,
  sortEpics,
} from "../../../src/core/query.js"
import type { Config, Epic, Issue } from "../../../src/schema/types.js"

function makeIssue(overrides: Partial<Issue> = {}): Issue {
  return {
    type: "issue",
    id: "is-test",
    title: "Test issue",
    status: "backlog",
    priority: 4,
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  }
}

const config: Config = {
  default_status: "backlog",
  statuses: [
    { name: "backlog" },
    { name: "on_deck" },
    { name: "in_progress" },
    { name: "review" },
    { name: "closed", terminal: true },
    { name: "wont_fix", terminal: true },
  ],
}

describe("getTerminalStatuses", () => {
  it("returns explicitly marked terminal statuses", () => {
    const result = getTerminalStatuses(config)
    expect(result).toEqual(new Set(["closed", "wont_fix"]))
  })

  it("falls back to last status when none are marked terminal", () => {
    const noTerminalConfig: Config = {
      default_status: "todo",
      statuses: [{ name: "todo" }, { name: "doing" }, { name: "done" }],
    }
    const result = getTerminalStatuses(noTerminalConfig)
    expect(result).toEqual(new Set(["done"]))
  })

  it("returns empty set when there are no statuses", () => {
    const emptyConfig: Config = {
      default_status: "todo",
      statuses: [],
    }
    const result = getTerminalStatuses(emptyConfig)
    expect(result).toEqual(new Set())
  })
})

describe("toListItem", () => {
  it("maps required fields with null for absent optionals", () => {
    const issue = makeIssue({ id: "is-abc1", title: "My issue", priority: 2 })
    const item = toListItem(issue)

    expect(item).toEqual({
      id: "is-abc1",
      title: "My issue",
      description: null,
      epic_id: null,
      status: "backlog",
      priority: 2,
      counts: { labels: 0, notes: 0, acceptance_criteria: 0 },
    })
  })

  it("maps present optional fields", () => {
    const issue = makeIssue({
      description: "Details",
      epic_id: "ep-1234",
      labels: [
        { id: "lb-1", value: "bug" },
        { id: "lb-2", value: "frontend" },
      ],
      notes: [{ id: "nt-1", value: "note" }],
      acceptance_criteria: [
        { id: "ac-1", value: "criterion 1" },
        { id: "ac-2", value: "criterion 2" },
        { id: "ac-3", value: "criterion 3" },
      ],
    })
    const item = toListItem(issue)

    expect(item.description).toBe("Details")
    expect(item.epic_id).toBe("ep-1234")
    expect(item.counts).toEqual({ labels: 2, notes: 1, acceptance_criteria: 3 })
  })
})

describe("sortIssues", () => {
  it("sorts by created_at descending", () => {
    const issues = [
      makeIssue({ id: "is-1", created_at: "2026-01-01T00:00:00Z" }),
      makeIssue({ id: "is-3", created_at: "2026-03-01T00:00:00Z" }),
      makeIssue({ id: "is-2", created_at: "2026-02-01T00:00:00Z" }),
    ]

    const sorted = sortIssues(issues, "created_at", "desc", config)
    expect(sorted.map((i) => i.id)).toEqual(["is-3", "is-2", "is-1"])
  })

  it("sorts by priority ascending (critical first)", () => {
    const issues = [
      makeIssue({ id: "is-low", priority: 4 }),
      makeIssue({ id: "is-crit", priority: 0 }),
      makeIssue({ id: "is-mid", priority: 2 }),
    ]

    const sorted = sortIssues(issues, "priority", "asc", config)
    expect(sorted.map((i) => i.id)).toEqual(["is-crit", "is-mid", "is-low"])
  })

  it("sorts by status using config order", () => {
    const issues = [
      makeIssue({ id: "is-review", status: "review" }),
      makeIssue({ id: "is-backlog", status: "backlog" }),
      makeIssue({ id: "is-inprog", status: "in_progress" }),
    ]

    const sorted = sortIssues(issues, "status", "asc", config)
    expect(sorted.map((i) => i.id)).toEqual([
      "is-backlog",
      "is-inprog",
      "is-review",
    ])
  })

  it("sorts by title descending", () => {
    const issues = [
      makeIssue({ id: "is-b", title: "Banana" }),
      makeIssue({ id: "is-a", title: "Apple" }),
      makeIssue({ id: "is-c", title: "Cherry" }),
    ]

    const sorted = sortIssues(issues, "title", "desc", config)
    expect(sorted.map((i) => i.id)).toEqual(["is-c", "is-b", "is-a"])
  })

  it("sorts by updated_at ascending with undefined sorted first", () => {
    const issues = [
      makeIssue({ id: "is-1", updated_at: "2026-03-01T00:00:00Z" }),
      makeIssue({ id: "is-2", updated_at: undefined }),
      makeIssue({ id: "is-3", updated_at: "2026-02-01T00:00:00Z" }),
    ]

    const sorted = sortIssues(issues, "updated_at", "asc", config)
    expect(sorted.map((i) => i.id)).toEqual(["is-2", "is-3", "is-1"])
  })

  it("does not mutate the original array", () => {
    const issues = [
      makeIssue({ id: "is-2", priority: 2 }),
      makeIssue({ id: "is-1", priority: 1 }),
    ]

    sortIssues(issues, "priority", "asc", config)
    expect(issues.at(0)?.id).toBe("is-2")
  })
})

function makeEpic(overrides: Partial<Epic> = {}): Epic {
  return {
    type: "epic",
    id: "ep-test",
    title: "Test epic",
    created_at: "2026-01-01T00:00:00.000Z",
    ...overrides,
  }
}

describe("computeIssueSummary", () => {
  it("returns empty summary for no issues", () => {
    const summary = computeIssueSummary([], config)
    expect(summary).toEqual({ total: 0, by_status: {}, all_terminal: true })
  })

  it("counts issues by status", () => {
    const issues = [
      makeIssue({ id: "is-1", status: "backlog" }),
      makeIssue({ id: "is-2", status: "backlog" }),
      makeIssue({ id: "is-3", status: "in_progress" }),
    ]
    const summary = computeIssueSummary(issues, config)
    expect(summary.total).toBe(3)
    expect(summary.by_status).toEqual({ backlog: 2, in_progress: 1 })
  })

  it("all_terminal is false when any issue is non-terminal", () => {
    const issues = [
      makeIssue({ id: "is-1", status: "closed" }),
      makeIssue({ id: "is-2", status: "backlog" }),
    ]
    expect(computeIssueSummary(issues, config).all_terminal).toBe(false)
  })

  it("all_terminal is true when all issues are terminal", () => {
    const issues = [
      makeIssue({ id: "is-1", status: "closed" }),
      makeIssue({ id: "is-2", status: "wont_fix" }),
    ]
    expect(computeIssueSummary(issues, config).all_terminal).toBe(true)
  })

  it("infers last status as terminal when none explicitly marked", () => {
    const noTerminalConfig: Config = {
      default_status: "todo",
      statuses: [{ name: "todo" }, { name: "doing" }, { name: "done" }],
    }
    const issues = [makeIssue({ id: "is-1", status: "done" })]
    expect(computeIssueSummary(issues, noTerminalConfig).all_terminal).toBe(
      true,
    )
  })
})

describe("toEpicListItem", () => {
  it("maps epic fields with null for absent description", () => {
    const epic = makeEpic({ id: "ep-abc1", title: "My epic" })
    const item = toEpicListItem(epic, [], config)
    expect(item).toEqual({
      id: "ep-abc1",
      title: "My epic",
      description: null,
      issue_summary: { total: 0, by_status: {}, all_terminal: true },
    })
  })

  it("includes description when present", () => {
    const epic = makeEpic({ description: "Details" })
    const item = toEpicListItem(epic, [], config)
    expect(item.description).toBe("Details")
  })

  it("computes issue_summary from child issues", () => {
    const epic = makeEpic()
    const children = [
      makeIssue({ id: "is-1", status: "backlog" }),
      makeIssue({ id: "is-2", status: "closed" }),
    ]
    const item = toEpicListItem(epic, children, config)
    expect(item.issue_summary.total).toBe(2)
    expect(item.issue_summary.by_status).toEqual({ backlog: 1, closed: 1 })
    expect(item.issue_summary.all_terminal).toBe(false)
  })
})

describe("sortEpics", () => {
  it("sorts by created_at descending", () => {
    const epics = [
      makeEpic({ id: "ep-1", created_at: "2026-01-01T00:00:00Z" }),
      makeEpic({ id: "ep-3", created_at: "2026-03-01T00:00:00Z" }),
      makeEpic({ id: "ep-2", created_at: "2026-02-01T00:00:00Z" }),
    ]

    const sorted = sortEpics(epics, "created_at", "desc")
    expect(sorted.map((e) => e.id)).toEqual(["ep-3", "ep-2", "ep-1"])
  })

  it("sorts by title ascending", () => {
    const epics = [
      makeEpic({ id: "ep-b", title: "Banana" }),
      makeEpic({ id: "ep-a", title: "Apple" }),
      makeEpic({ id: "ep-c", title: "Cherry" }),
    ]

    const sorted = sortEpics(epics, "title", "asc")
    expect(sorted.map((e) => e.id)).toEqual(["ep-a", "ep-b", "ep-c"])
  })

  it("sorts by updated_at ascending", () => {
    const epics = [
      makeEpic({ id: "ep-1", updated_at: "2026-03-01T00:00:00Z" }),
      makeEpic({ id: "ep-2", updated_at: undefined }),
      makeEpic({ id: "ep-3", updated_at: "2026-02-01T00:00:00Z" }),
    ]

    const sorted = sortEpics(epics, "updated_at", "asc")
    expect(sorted.map((e) => e.id)).toEqual(["ep-2", "ep-3", "ep-1"])
  })

  it("does not mutate the original array", () => {
    const epics = [
      makeEpic({ id: "ep-b", title: "Banana" }),
      makeEpic({ id: "ep-a", title: "Apple" }),
    ]

    sortEpics(epics, "title", "asc")
    expect(epics.at(0)?.id).toBe("ep-b")
  })
})
