import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr, writeEntity } from "./helpers.js"

describe("mem link", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("adds a bidirectional relation between two issues", async () => {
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

    const result = await runMem(["link", idA, idB], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // A should have B in related_to
    const showA = await runMem(["show", "issue", idA], testDir)
    const issueA = (
      JSON.parse(showA.stdout) as { data: { related_to: string[] } }
    ).data
    expect(issueA.related_to).toContain(idB)

    // B should have A in related_to (bidirectional)
    const showB = await runMem(["show", "issue", idB], testDir)
    const issueB = (
      JSON.parse(showB.stdout) as { data: { related_to: string[] } }
    ).data
    expect(issueB.related_to).toContain(idA)
  })

  it("silently skips reverse write when reverse link already exists", async () => {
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

    // Add a one-way relation from B to A first
    await runMem(["add", "relation", idB, idA], testDir)

    // Now link A to B — primary direction (A→B) is new, reverse (B→A) already exists
    const result = await runMem(["link", idA, idB], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // A should have B
    const showA = await runMem(["show", "issue", idA], testDir)
    const issueA = (
      JSON.parse(showA.stdout) as { data: { related_to: string[] } }
    ).data
    expect(issueA.related_to).toContain(idB)

    // B should have A (no duplicate)
    const showB = await runMem(["show", "issue", idB], testDir)
    const issueB = (
      JSON.parse(showB.stdout) as { data: { related_to: string[] } }
    ).data
    const count = issueB.related_to.filter((r: string) => r === idA).length
    expect(count).toBe(1)
  })

  it("returns INPUT_ERROR when no arguments are provided", async () => {
    const result = await runMem(["link"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when only one argument is provided", async () => {
    const result = await runMem(["link", "is-abc12345"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns SELF_REFERENCE when linking an issue to itself", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["link", id, id], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("SELF_REFERENCE")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent first ID", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Real issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["link", "is-nonexist", id], testDir)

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

    const result = await runMem(["link", id, "is-nonexist"], testDir)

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

    const result = await runMem(["link", issueId, epicId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns ALREADY_EXISTS when primary direction already exists", async () => {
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

    const result = await runMem(["link", idA, idB], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("ALREADY_EXISTS")
  })

  it("returns MUTUAL_EXCLUSIVITY when B is in A's blocked_by", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-issue001",
      title: "Issue A",
      status: "backlog",
      priority: 4,
      blocked_by: ["is-issue002"],
      created_at: new Date().toISOString(),
    })

    await writeEntity(testDir, {
      type: "issue",
      id: "is-issue002",
      title: "Issue B",
      status: "backlog",
      priority: 4,
      created_at: new Date().toISOString(),
    })

    const result = await runMem(["link", "is-issue001", "is-issue002"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("MUTUAL_EXCLUSIVITY")
  })

  it("returns MUTUAL_EXCLUSIVITY when A is in B's blocked_by", async () => {
    await writeEntity(testDir, {
      type: "issue",
      id: "is-issue001",
      title: "Issue A",
      status: "backlog",
      priority: 4,
      created_at: new Date().toISOString(),
    })

    await writeEntity(testDir, {
      type: "issue",
      id: "is-issue002",
      title: "Issue B",
      status: "backlog",
      priority: 4,
      blocked_by: ["is-issue001"],
      created_at: new Date().toISOString(),
    })

    const result = await runMem(["link", "is-issue001", "is-issue002"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("MUTUAL_EXCLUSIVITY")
  })

  it("sets updated_at on both issues after linking", async () => {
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
    await runMem(["link", idA, idB], testDir)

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
