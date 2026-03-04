import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

describe("mem update ac", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("updates the text of an acceptance criterion", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const addResult = await runMem(
      ["add", "ac", id, "Old criterion text"],
      testDir,
    )
    const acId = (JSON.parse(addResult.stdout) as { data: { ac_id: string } })
      .data.ac_id

    const result = await runMem(
      ["update", "ac", id, acId, "New criterion text"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // Verify via show
    const show = await runMem(["show", "issue", id], testDir)
    const issue = (
      JSON.parse(show.stdout) as {
        data: {
          acceptance_criteria: { id: string; value: string }[]
        }
      }
    ).data
    const ac = issue.acceptance_criteria.find((a) => a.id === acId)
    expect(ac?.value).toBe("New criterion text")
  })

  it("returns INPUT_ERROR when no arguments are provided", async () => {
    const result = await runMem(["update", "ac"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when only one argument is provided", async () => {
    const result = await runMem(["update", "ac", "is-abc12345"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when only two arguments are provided", async () => {
    const result = await runMem(
      ["update", "ac", "is-abc12345", "ac-fake"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent issue ID", async () => {
    const result = await runMem(
      ["update", "ac", "is-nonexist", "ac-fake", "New text"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns REFERENCE_NOT_FOUND when ID is an epic", async () => {
    const create = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(
      ["update", "ac", id, "ac-fake", "New text"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns ENTRY_NOT_FOUND when ac-id is not on issue", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(
      ["update", "ac", id, "ac-nonexist", "New text"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("ENTRY_NOT_FOUND")
  })

  it("returns NO_CHANGE when new text is identical to current text", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const addResult = await runMem(["add", "ac", id, "Same text"], testDir)
    const acId = (JSON.parse(addResult.stdout) as { data: { ac_id: string } })
      .data.ac_id

    const result = await runMem(
      ["update", "ac", id, acId, "Same text"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("NO_CHANGE")
  })

  it("returns VALIDATION_ERROR for text exceeding 300 characters", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const addResult = await runMem(["add", "ac", id, "Original text"], testDir)
    const acId = (JSON.parse(addResult.stdout) as { data: { ac_id: string } })
      .data.ac_id

    const longText = "a".repeat(301)
    const result = await runMem(["update", "ac", id, acId, longText], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("sets updated_at on the issue after updating an AC", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const addResult = await runMem(["add", "ac", id, "Original text"], testDir)
    const acId = (JSON.parse(addResult.stdout) as { data: { ac_id: string } })
      .data.ac_id

    const before = new Date().toISOString()
    await runMem(["update", "ac", id, acId, "Updated text"], testDir)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { updated_at: string } })
      .data
    expect(issue.updated_at).toBeDefined()
    expect(new Date(issue.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
  })
})
