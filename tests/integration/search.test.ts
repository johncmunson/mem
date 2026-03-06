import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, writeEntity } from "./helpers.js"

interface ListItem {
  id: string
  title: string
  description: string | null
  epic_id: string | null
  status: string
  priority: number
  counts: {
    labels: number
    notes: number
    acceptance_criteria: number
  }
}

describe("mem search", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  // --- Basic matching ---

  it("matches issues by title substring", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Fix the login bug",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Add new feature",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(["search", "bug"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data[0]?.title).toBe("Fix the login bug")
  })

  it("is case-insensitive", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Bug FIX Required",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })

    const result = await runMem(["search", "bug fix"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data[0]?.id).toBe("is-0001")
  })

  it("matches by description", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Auth work",
      description: "Implement JWT validation middleware",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Unrelated task",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(["search", "jwt"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data[0]?.id).toBe("is-0001")
  })

  it("matches by notes values", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Some issue",
      status: "backlog",
      priority: 4,
      notes: [{ id: "nt-0001", value: "This needs database migration" }],
      created_at: "2026-01-01T00:00:00Z",
    })

    const result = await runMem(["search", "migration"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data[0]?.id).toBe("is-0001")
  })

  it("matches by acceptance_criteria values", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Some issue",
      status: "backlog",
      priority: 4,
      acceptance_criteria: [
        { id: "ac-0001", value: "User can authenticate via OAuth" },
      ],
      created_at: "2026-01-01T00:00:00Z",
    })

    const result = await runMem(["search", "oauth"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data[0]?.id).toBe("is-0001")
  })

  it("matches multiple issues across different default fields", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Fix the auth module",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Unrelated task",
      description: "Needs auth review",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0003",
      title: "Another task",
      status: "backlog",
      priority: 4,
      notes: [{ id: "nt-0001", value: "Blocked on auth changes" }],
      created_at: "2026-01-03T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0004",
      title: "No match here",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-04T00:00:00Z",
    })

    const result = await runMem(["search", "auth"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(3)
    const ids = output.data.map((i) => i.id)
    expect(ids).toContain("is-0001")
    expect(ids).toContain("is-0002")
    expect(ids).toContain("is-0003")
  })

  // --- --field flag ---

  it("restricts search to specific field with --field", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Fix the widget",
      description: "The authentication module needs work",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })

    // Search description only — "widget" is in title, not description
    const result = await runMem(
      ["search", "widget", "--field", "description"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(0)
  })

  it("--field restricts to title only", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Fix the widget",
      description: "The authentication module needs work",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })

    const result = await runMem(
      ["search", "widget", "--field", "title"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data[0]?.id).toBe("is-0001")
  })

  it("--field notes excludes title and description matches", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Fix the auth bug",
      description: "Auth is broken",
      status: "backlog",
      priority: 4,
      notes: [{ id: "nt-0001", value: "Unrelated note" }],
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Other issue",
      status: "backlog",
      priority: 4,
      notes: [{ id: "nt-0002", value: "Check the auth flow" }],
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(
      ["search", "auth", "--field", "notes"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data[0]?.id).toBe("is-0002")
  })

  it("multiple --field flags are ORed", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Auth issue",
      status: "backlog",
      priority: 4,
      notes: [{ id: "nt-0001", value: "Needs database migration" }],
      created_at: "2026-01-01T00:00:00Z",
    })

    // Search in title and notes (match is in notes)
    const result = await runMem(
      ["search", "migration", "--field", "title", "--field", "notes"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
  })

  // --- Filter flags ---

  it("filters by --status (ANDed with text match)", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Bug in login",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Bug in checkout",
      status: "in_progress",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(
      ["search", "bug", "--status", "in_progress"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data[0]?.id).toBe("is-0002")
  })

  it("repeatable --status filters are ORed", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Bug backlog",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Bug in progress",
      status: "in_progress",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0003",
      title: "Bug in review",
      status: "review",
      priority: 4,
      created_at: "2026-01-03T00:00:00Z",
    })

    const result = await runMem(
      ["search", "bug", "--status", "backlog", "--status", "review"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(2)
    const ids = output.data.map((i) => i.id)
    expect(ids).toContain("is-0001")
    expect(ids).toContain("is-0003")
  })

  it("filters by --priority", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Critical bug",
      status: "backlog",
      priority: 0,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Low priority bug",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(["search", "bug", "--priority", "0"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data[0]?.id).toBe("is-0001")
  })

  it("filters by --label", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Bug in auth",
      status: "backlog",
      priority: 4,
      labels: [{ id: "lb-0001", value: "bug" }],
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Bug in payment",
      status: "backlog",
      priority: 4,
      labels: [{ id: "lb-0002", value: "feature" }],
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(["search", "bug", "--label", "bug"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data[0]?.id).toBe("is-0001")
  })

  it("filters by --epic", async () => {
    await writeEntity(testDir, {
      type: "epic",
      id: "ep-0001",
      title: "Auth epic",
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Bug in auth",
      status: "backlog",
      priority: 4,
      epic_id: "ep-0001",
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Bug elsewhere",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(["search", "bug", "--epic", "ep-0001"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data[0]?.id).toBe("is-0001")
  })

  it("filters by --no-epic", async () => {
    await writeEntity(testDir, {
      type: "epic",
      id: "ep-0001",
      title: "Auth epic",
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Bug in auth",
      status: "backlog",
      priority: 4,
      epic_id: "ep-0001",
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Bug standalone",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(["search", "bug", "--no-epic"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data[0]?.id).toBe("is-0002")
  })

  // --- Sort and limit ---

  it("default sort is created_at descending (newest first)", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Bug oldest",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Bug newest",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-03T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0003",
      title: "Bug middle",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(["search", "bug"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(3)
    expect(output.data[0]?.id).toBe("is-0002")
    expect(output.data[1]?.id).toBe("is-0003")
    expect(output.data[2]?.id).toBe("is-0001")
  })

  it("--sort priority defaults to ascending (critical first)", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Low bug",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Critical bug",
      status: "backlog",
      priority: 0,
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(
      ["search", "bug", "--sort", "priority"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(2)
    expect(output.data[0]?.id).toBe("is-0002") // priority 0 first
    expect(output.data[1]?.id).toBe("is-0001") // priority 4 second
  })

  it("sorts by --sort priority --asc", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Low bug",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Critical bug",
      status: "backlog",
      priority: 0,
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(
      ["search", "bug", "--sort", "priority", "--asc"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(2)
    expect(output.data[0]?.id).toBe("is-0002") // priority 0 first
    expect(output.data[1]?.id).toBe("is-0001") // priority 4 second
  })

  it("applies --limit", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Bug one",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Bug two",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0003",
      title: "Bug three",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-03T00:00:00Z",
    })

    const result = await runMem(["search", "bug", "--limit", "2"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(2)
  })

  // --- Empty results ---

  it("returns empty array when no issues match", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Add feature",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })

    const result = await runMem(["search", "nonexistent"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(0)
  })

  it("returns empty array when database is empty", async () => {
    const result = await runMem(["search", "anything"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(0)
  })

  // --- Error cases ---

  it("returns INPUT_ERROR when query is missing", async () => {
    const result = await runMem(["search"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = JSON.parse(result.stderr) as { error: string; message: string }
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when first arg is a flag (query missing)", async () => {
    const result = await runMem(
      ["search", "--field", "title"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = JSON.parse(result.stderr) as { error: string; message: string }
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns NOT_INITIALIZED when .mem/ does not exist", async () => {
    const freshDir = await mkdtemp(join(tmpdir(), "mem-noinit-"))
    try {
      const result = await runMem(["search", "query"], freshDir)
      expect(result.exitCode).not.toBe(0)
      const err = JSON.parse(result.stderr) as {
        error: string
        message: string
      }
      expect(err.error).toBe("NOT_INITIALIZED")
    } finally {
      await rm(freshDir, { recursive: true, force: true })
    }
  })

  it("returns VALIDATION_ERROR for invalid --field value", async () => {
    const result = await runMem(
      ["search", "query", "--field", "invalid"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = JSON.parse(result.stderr) as { error: string; message: string }
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns INPUT_ERROR when both --asc and --desc are set", async () => {
    const result = await runMem(["search", "query", "--asc", "--desc"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = JSON.parse(result.stderr) as { error: string; message: string }
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when both --epic and --no-epic are set", async () => {
    const result = await runMem(
      ["search", "query", "--epic", "ep-0001", "--no-epic"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = JSON.parse(result.stderr) as { error: string; message: string }
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns VALIDATION_ERROR for invalid --sort field", async () => {
    const result = await runMem(["search", "query", "--sort", "bogus"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = JSON.parse(result.stderr) as { error: string; message: string }
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns LABEL_NOT_ALLOWED for unconfigured label", async () => {
    const result = await runMem(
      ["search", "query", "--label", "nonexistent"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = JSON.parse(result.stderr) as { error: string; message: string }
    expect(err.error).toBe("LABEL_NOT_ALLOWED")
  })

  it("returns VALIDATION_ERROR for unknown status", async () => {
    const result = await runMem(
      ["search", "query", "--status", "nonexistent"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = JSON.parse(result.stderr) as { error: string; message: string }
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  // --- Response shape ---

  it("returns same shape as mem list issues", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Bug report",
      description: "Something broke",
      status: "in_progress",
      priority: 2,
      labels: [{ id: "lb-0001", value: "bug" }],
      notes: [{ id: "nt-0001", value: "Investigating" }],
      acceptance_criteria: [{ id: "ac-0001", value: "Fix is verified" }],
      epic_id: "ep-0001",
      created_at: "2026-01-01T00:00:00Z",
    })

    const result = await runMem(["search", "bug"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data[0]).toEqual({
      id: "is-0001",
      title: "Bug report",
      description: "Something broke",
      epic_id: "ep-0001",
      status: "in_progress",
      priority: 2,
      counts: {
        labels: 1,
        notes: 1,
        acceptance_criteria: 1,
      },
    })
  })

  it("does not search epics, only issues", async () => {
    await writeEntity(testDir, {
      type: "epic",
      id: "ep-0001",
      title: "Bug tracking epic",
      created_at: "2026-01-01T00:00:00Z",
    })

    const result = await runMem(["search", "bug"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(0)
  })
})
