import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, writeEntity } from "./helpers.js"

describe("mem count", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("counts all issues when no filters provided", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "First issue",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Second issue",
      status: "in_progress",
      priority: 2,
      created_at: "2026-01-02T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "epic",
      id: "ep-0001",
      title: "An epic",
      created_at: "2026-01-01T00:00:00Z",
    })

    const result = await runMem(["count"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: { count: number } }
    expect(output.data).toEqual({ count: 2 })
  })

  it("returns count 0 when database is empty", async () => {
    const result = await runMem(["count"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: { count: number } }
    expect(output.data).toEqual({ count: 0 })
  })

  // --- Filter flags ---

  it("filters by --status", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Backlog issue",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "In progress issue",
      status: "in_progress",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0003",
      title: "Another backlog",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-03T00:00:00Z",
    })

    const result = await runMem(["count", "--status", "backlog"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: { count: number } }
    expect(output.data).toEqual({ count: 2 })
  })

  it("repeatable --status filters are ORed", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Backlog",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "In progress",
      status: "in_progress",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0003",
      title: "In review",
      status: "review",
      priority: 4,
      created_at: "2026-01-03T00:00:00Z",
    })

    const result = await runMem(
      ["count", "--status", "backlog", "--status", "review"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: { count: number } }
    expect(output.data).toEqual({ count: 2 })
  })

  it("filters by --priority", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Critical",
      status: "backlog",
      priority: 0,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Low priority",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(["count", "--priority", "0"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: { count: number } }
    expect(output.data).toEqual({ count: 1 })
  })

  it("filters by --label", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Bug issue",
      status: "backlog",
      priority: 4,
      labels: [{ id: "lb-0001", value: "bug" }],
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Feature issue",
      status: "backlog",
      priority: 4,
      labels: [{ id: "lb-0002", value: "feature" }],
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(["count", "--label", "bug"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: { count: number } }
    expect(output.data).toEqual({ count: 1 })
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
      title: "In epic",
      status: "backlog",
      priority: 4,
      epic_id: "ep-0001",
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Standalone",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(["count", "--epic", "ep-0001"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: { count: number } }
    expect(output.data).toEqual({ count: 1 })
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
      title: "In epic",
      status: "backlog",
      priority: 4,
      epic_id: "ep-0001",
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Standalone",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(["count", "--no-epic"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: { count: number } }
    expect(output.data).toEqual({ count: 1 })
  })

  it("multiple filters are ANDed together", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Bug in backlog",
      status: "backlog",
      priority: 0,
      labels: [{ id: "lb-0001", value: "bug" }],
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Bug in progress",
      status: "in_progress",
      priority: 0,
      labels: [{ id: "lb-0002", value: "bug" }],
      created_at: "2026-01-02T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0003",
      title: "Feature in backlog",
      status: "backlog",
      priority: 0,
      labels: [{ id: "lb-0003", value: "feature" }],
      created_at: "2026-01-03T00:00:00Z",
    })

    const result = await runMem(
      ["count", "--status", "backlog", "--label", "bug"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: { count: number } }
    expect(output.data).toEqual({ count: 1 })
  })

  // --- Error cases ---

  it("returns NOT_INITIALIZED when .mem/ does not exist", async () => {
    const freshDir = await mkdtemp(join(tmpdir(), "mem-noinit-"))
    try {
      const result = await runMem(["count"], freshDir)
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

  it("returns INPUT_ERROR when --epic and --no-epic are both set", async () => {
    const result = await runMem(
      ["count", "--epic", "ep-0001", "--no-epic"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = JSON.parse(result.stderr) as { error: string; message: string }
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns VALIDATION_ERROR for unknown status", async () => {
    const result = await runMem(["count", "--status", "nonexistent"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = JSON.parse(result.stderr) as { error: string; message: string }
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR for invalid priority", async () => {
    const result = await runMem(["count", "--priority", "5"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = JSON.parse(result.stderr) as { error: string; message: string }
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns LABEL_NOT_ALLOWED for unconfigured label", async () => {
    const result = await runMem(["count", "--label", "nonexistent"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = JSON.parse(result.stderr) as { error: string; message: string }
    expect(err.error).toBe("LABEL_NOT_ALLOWED")
  })
})
