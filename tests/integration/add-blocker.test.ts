import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr, writeEntity } from "./helpers.js"

describe("mem add blocker", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("adds a blocker to an issue", async () => {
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

    const result = await runMem(["add", "blocker", idA, idB], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // Verify via show
    const show = await runMem(["show", "issue", idA], testDir)
    const issue = (
      JSON.parse(show.stdout) as { data: { blocked_by: string[] } }
    ).data
    expect(issue.blocked_by).toContain(idB)
  })

  it("returns INPUT_ERROR when no arguments are provided", async () => {
    const result = await runMem(["add", "blocker"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when only one argument is provided", async () => {
    const result = await runMem(["add", "blocker", "is-abc12345"], testDir)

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

    const result = await runMem(["add", "blocker", "is-nonexist", id], testDir)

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

    const result = await runMem(["add", "blocker", id, "is-nonexist"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns SELF_REFERENCE when an issue tries to block itself", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "blocker", id, id], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("SELF_REFERENCE")
  })

  it("returns ALREADY_EXISTS when blocker is already present", async () => {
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

    // Add blocker once
    await runMem(["add", "blocker", idA, idB], testDir)

    // Add the same blocker again
    const result = await runMem(["add", "blocker", idA, idB], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("ALREADY_EXISTS")
  })

  it("returns CYCLE_DETECTED for a direct cycle", async () => {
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

    // A is blocked by B
    await runMem(["add", "blocker", idA, idB], testDir)

    // B blocked by A would create cycle B → A → B
    const result = await runMem(["add", "blocker", idB, idA], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("CYCLE_DETECTED")
  })

  it("returns CYCLE_DETECTED for a transitive cycle", async () => {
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

    const createC = await runMem(
      ["create", "issue", "--title", "Issue C"],
      testDir,
    )
    const idC = (JSON.parse(createC.stdout) as { data: { id: string } }).data.id

    // A blocked by B, B blocked by C
    await runMem(["add", "blocker", idA, idB], testDir)
    await runMem(["add", "blocker", idB, idC], testDir)

    // C blocked by A would create cycle C → A → B → C
    const result = await runMem(["add", "blocker", idC, idA], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("CYCLE_DETECTED")
  })

  it("returns MUTUAL_EXCLUSIVITY when blocker-id is in related_to", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-issue001",
      title: "Issue with relation",
      status: "backlog",
      priority: 4,
      related_to: ["is-related1"],
      created_at: new Date().toISOString(),
    })

    await writeEntity(testDir, {
      type: "issue",
      id: "is-related1",
      title: "Related issue",
      status: "backlog",
      priority: 4,
      created_at: new Date().toISOString(),
    })

    // Try to add is-related1 as a blocker — it's already in related_to
    const result = await runMem(
      ["add", "blocker", "is-issue001", "is-related1"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("MUTUAL_EXCLUSIVITY")
  })

  it("sets updated_at on the issue after adding a blocker", async () => {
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

    const before = new Date().toISOString()
    await runMem(["add", "blocker", idA, idB], testDir)

    const show = await runMem(["show", "issue", idA], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { updated_at: string } })
      .data
    expect(issue.updated_at).toBeDefined()
    expect(new Date(issue.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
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

    const result = await runMem(["add", "blocker", epicId, issueId], testDir)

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

    const result = await runMem(["add", "blocker", issueId, epicId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })
})
