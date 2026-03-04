import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

describe("mem set title", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("sets title on a standalone issue", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Original title"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["set", "title", id, "New title"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // Verify the title was updated
    const show = await runMem(["show", "issue", id], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { title: string } }).data
    expect(issue.title).toBe("New title")
  })

  it("sets title on an epic", async () => {
    const create = await runMem(
      ["create", "epic", "--title", "Original epic"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["set", "title", id, "Renamed epic"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    const show = await runMem(["show", "epic", id], testDir)
    const epic = (JSON.parse(show.stdout) as { data: { title: string } }).data
    expect(epic.title).toBe("Renamed epic")
  })

  it("returns INPUT_ERROR when no ID is provided", async () => {
    const result = await runMem(["set", "title"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when no title is provided", async () => {
    const result = await runMem(["set", "title", "is-abc12345"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent ID", async () => {
    const result = await runMem(
      ["set", "title", "is-nonexist", "New title"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns DUPLICATE_TITLE when another issue in the same scope has the title", async () => {
    await runMem(["create", "issue", "--title", "Existing title"], testDir)
    const create = await runMem(
      ["create", "issue", "--title", "To rename"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["set", "title", id, "Existing title"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("DUPLICATE_TITLE")
  })

  it("allows the same title in a different scope (different epic)", async () => {
    const epic1 = await runMem(["create", "epic", "--title", "Epic 1"], testDir)
    const epicId1 = (JSON.parse(epic1.stdout) as { data: { id: string } }).data
      .id
    const epic2 = await runMem(["create", "epic", "--title", "Epic 2"], testDir)
    const epicId2 = (JSON.parse(epic2.stdout) as { data: { id: string } }).data
      .id

    await runMem(
      ["create", "issue", "--title", "Same name", "--epic", epicId1],
      testDir,
    )
    const create = await runMem(
      ["create", "issue", "--title", "Will rename", "--epic", epicId2],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["set", "title", id, "Same name"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)
  })

  it("sets updated_at on the entity after title change", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Before"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const before = new Date().toISOString()
    await runMem(["set", "title", id, "After"], testDir)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (
      JSON.parse(show.stdout) as {
        data: { updated_at: string }
      }
    ).data
    expect(issue.updated_at).toBeDefined()
    expect(new Date(issue.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
  })

  it("returns DUPLICATE_TITLE when another epic has the title", async () => {
    await runMem(["create", "epic", "--title", "Existing epic"], testDir)
    const create = await runMem(
      ["create", "epic", "--title", "To rename epic"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["set", "title", id, "Existing epic"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("DUPLICATE_TITLE")
  })

  it("returns VALIDATION_ERROR for empty title", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Valid title"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["set", "title", id, ""], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR for title exceeding 300 characters", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Valid title"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const longTitle = "a".repeat(301)
    const result = await runMem(["set", "title", id, longTitle], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })
})
