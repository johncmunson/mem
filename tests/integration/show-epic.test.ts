import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

describe("mem show epic", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("returns the complete state of an epic with empty issue_summary", async () => {
    const createResult = await runMem(
      [
        "create",
        "epic",
        "--title",
        "Auth overhaul",
        "--description",
        "Revamp auth",
      ],
      testDir,
    )
    const epicId = (JSON.parse(createResult.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["show", "epic", epicId], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: Record<string, unknown>
    }
    const epic = output.data
    expect(epic.type).toBe("epic")
    expect(epic.id).toBe(epicId)
    expect(epic.title).toBe("Auth overhaul")
    expect(epic.description).toBe("Revamp auth")
    expect(epic.labels).toEqual([])
    expect(epic.notes).toEqual([])
    expect(epic.created_at).toEqual(expect.any(String))
    expect(epic.updated_at).toBeNull()
    expect(epic.issue_summary).toEqual({
      total: 0,
      by_status: {},
      all_terminal: true,
    })
    // No issues key when --issues flag not provided
    expect(epic).not.toHaveProperty("issues")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent epic", async () => {
    const result = await runMem(["show", "epic", "ep-nonexistent"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns REFERENCE_NOT_FOUND when ID is an issue, not an epic", async () => {
    const issueResult = await runMem(
      ["create", "issue", "--title", "Some issue"],
      testDir,
    )
    const issueId = (JSON.parse(issueResult.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["show", "epic", issueId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns INPUT_ERROR when no ID argument is provided", async () => {
    const result = await runMem(["show", "epic"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns NOT_INITIALIZED when .mem/ does not exist", async () => {
    const freshDir = await mkdtemp(join(tmpdir(), "mem-noinit-"))
    try {
      const result = await runMem(["show", "epic", "ep-abc"], freshDir)
      expect(result.exitCode).not.toBe(0)
      const err = parseStderr(result.stderr)
      expect(err.error).toBe("NOT_INITIALIZED")
    } finally {
      await rm(freshDir, { recursive: true, force: true })
    }
  })

  it("computes issue_summary from child issues", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "Auth epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicResult.stdout) as { data: { id: string } })
      .data.id

    // Create two issues belonging to the epic
    await runMem(
      ["create", "issue", "--title", "Issue 1", "--epic", epicId],
      testDir,
    )
    await runMem(
      [
        "create",
        "issue",
        "--title",
        "Issue 2",
        "--epic",
        epicId,
        "--priority",
        "1",
      ],
      testDir,
    )
    // Create a standalone issue that should NOT count
    await runMem(["create", "issue", "--title", "Standalone"], testDir)

    const result = await runMem(["show", "epic", epicId], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: {
        issue_summary: {
          total: number
          by_status: Record<string, number>
          all_terminal: boolean
        }
      }
    }
    const summary = output.data.issue_summary
    expect(summary.total).toBe(2)
    expect(summary.by_status).toEqual({ backlog: 2 })
    expect(summary.all_terminal).toBe(false)
  })

  it("includes child issues when --issues flag is provided", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "Feature epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicResult.stdout) as { data: { id: string } })
      .data.id

    const issueResult = await runMem(
      [
        "create",
        "issue",
        "--title",
        "Child issue",
        "--epic",
        epicId,
        "--priority",
        "2",
      ],
      testDir,
    )
    const issueId = (JSON.parse(issueResult.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["show", "epic", epicId, "--issues"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: Record<string, unknown> & {
        issues: {
          id: string
          title: string
          description: string | null
          epic_id: string | null
          status: string
          priority: number
          counts: { labels: number; notes: number; acceptance_criteria: number }
        }[]
      }
    }
    expect(output.data.issues).toHaveLength(1)
    expect(output.data.issues[0]?.id).toBe(issueId)
    expect(output.data.issues[0]?.title).toBe("Child issue")
    expect(output.data.issues[0]?.epic_id).toBe(epicId)
    expect(output.data.issues[0]?.status).toBe("backlog")
    expect(output.data.issues[0]?.priority).toBe(2)
    expect(output.data.issues[0]?.counts).toEqual({
      labels: 0,
      notes: 0,
      acceptance_criteria: 0,
    })
  })

  it("returns empty issues array when --issues flag is provided but epic has no children", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "Empty epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicResult.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["show", "epic", epicId, "--issues"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: Record<string, unknown> & { issues: unknown[] }
    }
    expect(output.data.issues).toEqual([])
  })
})
