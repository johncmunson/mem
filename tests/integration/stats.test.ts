import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, writeEntity } from "./helpers.js"

interface StatsResult {
  issues: {
    total: number
    by_status: Record<string, number>
  }
  epics: {
    total: number
    all_terminal: number
  }
}

describe("mem stats", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("returns zeros for empty database with all configured statuses", async () => {
    const result = await runMem(["stats"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: StatsResult }
    expect(output.data).toEqual({
      issues: {
        total: 0,
        by_status: {
          backlog: 0,
          on_deck: 0,
          in_progress: 0,
          review: 0,
          closed: 0,
          wont_fix: 0,
        },
      },
      epics: {
        total: 0,
        all_terminal: 0,
      },
    })
  })

  it("counts issues by status with all configured statuses present", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Issue A",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Issue B",
      status: "backlog",
      priority: 2,
      created_at: "2026-01-02T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0003",
      title: "Issue C",
      status: "in_progress",
      priority: 1,
      created_at: "2026-01-03T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0004",
      title: "Issue D",
      status: "closed",
      priority: 3,
      closed_at: "2026-01-04T00:00:00Z",
      created_at: "2026-01-04T00:00:00Z",
    })

    const result = await runMem(["stats"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: StatsResult }
    expect(output.data.issues).toEqual({
      total: 4,
      by_status: {
        backlog: 2,
        on_deck: 0,
        in_progress: 1,
        review: 0,
        closed: 1,
        wont_fix: 0,
      },
    })
  })

  it("counts epics and all_terminal correctly", async () => {
    // Epic with all terminal children → all_terminal
    await writeEntity(testDir, {
      type: "epic",
      id: "ep-0001",
      title: "Done epic",
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Closed child",
      status: "closed",
      priority: 4,
      epic_id: "ep-0001",
      closed_at: "2026-01-01T00:00:00Z",
      created_at: "2026-01-01T00:00:00Z",
    })

    // Epic with mixed children → NOT all_terminal
    await writeEntity(testDir, {
      type: "epic",
      id: "ep-0002",
      title: "Open epic",
      created_at: "2026-01-02T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Open child",
      status: "backlog",
      priority: 4,
      epic_id: "ep-0002",
      created_at: "2026-01-02T00:00:00Z",
    })

    // Epic with no children → vacuously all_terminal
    await writeEntity(testDir, {
      type: "epic",
      id: "ep-0003",
      title: "Empty epic",
      created_at: "2026-01-03T00:00:00Z",
    })

    const result = await runMem(["stats"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: StatsResult }
    expect(output.data.epics).toEqual({
      total: 3,
      all_terminal: 2, // ep-0001 (all closed) + ep-0003 (empty, vacuously true)
    })
  })

  it("includes standalone issues in counts (not just epic children)", async () => {
    // Standalone issue (no epic)
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Standalone",
      status: "review",
      priority: 2,
      created_at: "2026-01-01T00:00:00Z",
    })
    // Epic child issue
    await writeEntity(testDir, {
      type: "epic",
      id: "ep-0001",
      title: "Some epic",
      created_at: "2026-01-01T00:00:00Z",
    })
    await writeEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Epic child",
      status: "review",
      priority: 3,
      epic_id: "ep-0001",
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(["stats"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: StatsResult }
    expect(output.data.issues.total).toBe(2)
    expect(output.data.issues.by_status.review).toBe(2)
    expect(output.data.epics.total).toBe(1)
  })

  it("returns NOT_INITIALIZED when .mem/ does not exist", async () => {
    const freshDir = await mkdtemp(join(tmpdir(), "mem-noinit-"))
    try {
      const result = await runMem(["stats"], freshDir)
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
})
