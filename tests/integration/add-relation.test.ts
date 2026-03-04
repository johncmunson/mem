import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr, writeEntity } from "./helpers.js"

describe("mem add relation", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("adds a one-way relation from one issue to another", async () => {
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

    const result = await runMem(["add", "relation", idA, idB], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // Verify via show — A should have B in related_to
    const showA = await runMem(["show", "issue", idA], testDir)
    const issueA = (
      JSON.parse(showA.stdout) as { data: { related_to: string[] } }
    ).data
    expect(issueA.related_to).toContain(idB)

    // B should NOT have A in related_to (one-way)
    const showB = await runMem(["show", "issue", idB], testDir)
    const issueB = (
      JSON.parse(showB.stdout) as { data: { related_to: string[] } }
    ).data
    expect(issueB.related_to).not.toContain(idA)
  })

  it("returns INPUT_ERROR when no arguments are provided", async () => {
    const result = await runMem(["add", "relation"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when only one argument is provided", async () => {
    const result = await runMem(["add", "relation", "is-abc12345"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns SELF_REFERENCE when an issue tries to relate to itself", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "relation", id, id], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("SELF_REFERENCE")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent issue ID", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Real issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "relation", "is-nonexist", id], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent target ID", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Real issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "relation", id, "is-nonexist"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns REFERENCE_NOT_FOUND when the source ID is an epic", async () => {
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

    const result = await runMem(["add", "relation", epicId, issueId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns REFERENCE_NOT_FOUND when the target ID is an epic", async () => {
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

    const result = await runMem(["add", "relation", issueId, epicId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns ALREADY_EXISTS when relation already exists", async () => {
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

    await runMem(["add", "relation", idA, idB], testDir)

    const result = await runMem(["add", "relation", idA, idB], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("ALREADY_EXISTS")
  })

  it("returns MUTUAL_EXCLUSIVITY when target is in blocked_by", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-issue001",
      title: "Issue with blocker",
      status: "backlog",
      priority: 4,
      blocked_by: ["is-blocker1"],
      created_at: new Date().toISOString(),
    })

    await writeEntity(testDir, {
      type: "issue",
      id: "is-blocker1",
      title: "Blocker issue",
      status: "backlog",
      priority: 4,
      created_at: new Date().toISOString(),
    })

    const result = await runMem(
      ["add", "relation", "is-issue001", "is-blocker1"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("MUTUAL_EXCLUSIVITY")
  })

  it("sets updated_at on the issue after adding a relation", async () => {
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
    await runMem(["add", "relation", idA, idB], testDir)

    const show = await runMem(["show", "issue", idA], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { updated_at: string } })
      .data
    expect(issue.updated_at).toBeDefined()
    expect(new Date(issue.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
  })
})
