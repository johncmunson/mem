import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

describe("mem unlink", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("removes a bidirectional relation between two issues", async () => {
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

    // Link first
    await runMem(["link", idA, idB], testDir)

    // Unlink
    const result = await runMem(["unlink", idA, idB], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // Neither should have the other in related_to
    const showA = await runMem(["show", "issue", idA], testDir)
    const issueA = (
      JSON.parse(showA.stdout) as { data: { related_to: string[] } }
    ).data
    expect(issueA.related_to).not.toContain(idB)

    const showB = await runMem(["show", "issue", idB], testDir)
    const issueB = (
      JSON.parse(showB.stdout) as { data: { related_to: string[] } }
    ).data
    expect(issueB.related_to).not.toContain(idA)
  })

  it("silently skips reverse removal when reverse link does not exist", async () => {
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

    // Add a one-way relation from A to B (not bidirectional)
    await runMem(["add", "relation", idA, idB], testDir)

    // Unlink should still work — removes A→B, silently skips B→A
    const result = await runMem(["unlink", idA, idB], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // A should no longer have B
    const showA = await runMem(["show", "issue", idA], testDir)
    const issueA = (
      JSON.parse(showA.stdout) as { data: { related_to: string[] } }
    ).data
    expect(issueA.related_to).not.toContain(idB)
  })

  it("returns INPUT_ERROR when no arguments are provided", async () => {
    const result = await runMem(["unlink"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when only one argument is provided", async () => {
    const result = await runMem(["unlink", "is-abc12345"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent first ID", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Real issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["unlink", "is-nonexist", id], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent second ID", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Real issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["unlink", id, "is-nonexist"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns REFERENCE_NOT_FOUND when an ID is an epic", async () => {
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

    const result = await runMem(["unlink", issueId, epicId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns ENTRY_NOT_FOUND when primary relation does not exist", async () => {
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

    const result = await runMem(["unlink", idA, idB], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("ENTRY_NOT_FOUND")
  })

  it("sets updated_at on both issues after unlinking", async () => {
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

    await runMem(["link", idA, idB], testDir)

    const before = new Date().toISOString()
    await runMem(["unlink", idA, idB], testDir)

    const showA = await runMem(["show", "issue", idA], testDir)
    const issueA = (
      JSON.parse(showA.stdout) as { data: { updated_at: string } }
    ).data
    expect(issueA.updated_at).toBeDefined()
    expect(new Date(issueA.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )

    const showB = await runMem(["show", "issue", idB], testDir)
    const issueB = (
      JSON.parse(showB.stdout) as { data: { updated_at: string } }
    ).data
    expect(issueB.updated_at).toBeDefined()
    expect(new Date(issueB.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
  })
})
