import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

describe("mem set description", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("sets description on an issue", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(
      ["set", "description", id, "New description"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { description: string } })
      .data
    expect(issue.description).toBe("New description")
  })

  it("sets description on an epic", async () => {
    const create = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(
      ["set", "description", id, "Epic description"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    const show = await runMem(["show", "epic", id], testDir)
    const epic = (JSON.parse(show.stdout) as { data: { description: string } })
      .data
    expect(epic.description).toBe("Epic description")
  })

  it("overwrites an existing description", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test", "--description", "Old"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["set", "description", id, "Updated"], testDir)

    expect(result.exitCode).toBe(0)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { description: string } })
      .data
    expect(issue.description).toBe("Updated")
  })

  it("sets updated_at after description change", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const before = new Date().toISOString()
    await runMem(["set", "description", id, "A description"], testDir)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { updated_at: string } })
      .data
    expect(issue.updated_at).toBeDefined()
    expect(new Date(issue.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
  })

  it("allows empty string as description", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test", "--description", "Has desc"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["set", "description", id, ""], testDir)

    expect(result.exitCode).toBe(0)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { description: string } })
      .data
    expect(issue.description).toBe("")
  })

  it("returns INPUT_ERROR when no ID is provided", async () => {
    const result = await runMem(["set", "description"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when no description is provided", async () => {
    const result = await runMem(["set", "description", "is-abc12345"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent ID", async () => {
    const result = await runMem(
      ["set", "description", "is-nonexist", "Some desc"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns VALIDATION_ERROR for description exceeding 2500 characters", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const longDesc = "a".repeat(2501)
    const result = await runMem(["set", "description", id, longDesc], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("allows duplicate descriptions across issues", async () => {
    const create1 = await runMem(
      ["create", "issue", "--title", "Issue 1", "--description", "Same desc"],
      testDir,
    )
    expect(create1.exitCode).toBe(0)

    const create2 = await runMem(
      ["create", "issue", "--title", "Issue 2"],
      testDir,
    )
    const id2 = (JSON.parse(create2.stdout) as { data: { id: string } }).data.id

    const result = await runMem(
      ["set", "description", id2, "Same desc"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)
  })
})
