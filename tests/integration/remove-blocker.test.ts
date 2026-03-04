import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

describe("mem remove blocker", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("removes a blocker from an issue", async () => {
    const createA = await runMem(
      ["create", "issue", "--title", "Issue A"],
      testDir,
    )
    const idA = (JSON.parse(createA.stdout) as { data: { id: string } }).data.id

    const createB = await runMem(
      ["create", "issue", "--title", "Issue B"],
      testDir,
    )
    const idB = (JSON.parse(createB.stdout) as { data: { id: string } }).data.id

    // Add blocker first
    await runMem(["add", "blocker", idA, idB], testDir)

    // Remove it
    const result = await runMem(["remove", "blocker", idA, idB], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // Verify via show
    const show = await runMem(["show", "issue", idA], testDir)
    const issue = (
      JSON.parse(show.stdout) as { data: { blocked_by?: string[] } }
    ).data
    expect(issue.blocked_by ?? []).not.toContain(idB)
  })

  it("returns INPUT_ERROR when no arguments are provided", async () => {
    const result = await runMem(["remove", "blocker"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when only one argument is provided", async () => {
    const result = await runMem(["remove", "blocker", "is-abc12345"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent issue ID", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Real issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(
      ["remove", "blocker", "is-nonexist", id],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent blocker ID", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Real issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(
      ["remove", "blocker", id, "is-nonexist"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns REFERENCE_NOT_FOUND when the issue ID is an epic", async () => {
    const createEpic = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const epicId = (JSON.parse(createEpic.stdout) as { data: { id: string } })
      .data.id

    const createIssue = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const issueId = (JSON.parse(createIssue.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["remove", "blocker", epicId, issueId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns REFERENCE_NOT_FOUND when the blocker ID is an epic", async () => {
    const createIssue = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const issueId = (JSON.parse(createIssue.stdout) as { data: { id: string } })
      .data.id

    const createEpic = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const epicId = (JSON.parse(createEpic.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["remove", "blocker", issueId, epicId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns ENTRY_NOT_FOUND when blocker is not in blocked_by", async () => {
    const createA = await runMem(
      ["create", "issue", "--title", "Issue A"],
      testDir,
    )
    const idA = (JSON.parse(createA.stdout) as { data: { id: string } }).data.id

    const createB = await runMem(
      ["create", "issue", "--title", "Issue B"],
      testDir,
    )
    const idB = (JSON.parse(createB.stdout) as { data: { id: string } }).data.id

    // Never added B as a blocker of A
    const result = await runMem(["remove", "blocker", idA, idB], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("ENTRY_NOT_FOUND")
  })

  it("sets updated_at on the issue after removing a blocker", async () => {
    const createA = await runMem(
      ["create", "issue", "--title", "Issue A"],
      testDir,
    )
    const idA = (JSON.parse(createA.stdout) as { data: { id: string } }).data.id

    const createB = await runMem(
      ["create", "issue", "--title", "Issue B"],
      testDir,
    )
    const idB = (JSON.parse(createB.stdout) as { data: { id: string } }).data.id

    await runMem(["add", "blocker", idA, idB], testDir)

    const before = new Date().toISOString()
    await runMem(["remove", "blocker", idA, idB], testDir)

    const show = await runMem(["show", "issue", idA], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { updated_at: string } })
      .data
    expect(issue.updated_at).toBeDefined()
    expect(new Date(issue.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
  })
})
