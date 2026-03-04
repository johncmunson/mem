import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

describe("mem add ac", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("adds an acceptance criterion to an issue and returns the ac_id", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(
      ["add", "ac", id, "User can log in with valid credentials"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: { ac_id: string }
    }
    expect(output.data.ac_id).toMatch(/^ac-/)

    // Verify via show
    const show = await runMem(["show", "issue", id], testDir)
    const issue = (
      JSON.parse(show.stdout) as {
        data: {
          acceptance_criteria: { id: string; value: string }[]
        }
      }
    ).data
    expect(issue.acceptance_criteria).toHaveLength(1)
    expect(issue.acceptance_criteria[0]?.value).toBe(
      "User can log in with valid credentials",
    )
  })

  it("returns INPUT_ERROR when no arguments are provided", async () => {
    const result = await runMem(["add", "ac"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when only one argument is provided", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "ac", id], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent issue ID", async () => {
    const result = await runMem(
      ["add", "ac", "is-nonexist", "Some criterion"],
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

    const result = await runMem(["add", "ac", id, "Some criterion"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns VALIDATION_ERROR for text exceeding 300 characters", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const longText = "a".repeat(301)
    const result = await runMem(["add", "ac", id, longText], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns LIMIT_EXCEEDED when issue already has 15 acceptance criteria", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    for (let i = 0; i < 15; i++) {
      await runMem(["add", "ac", id, `Criterion ${String(i)}`], testDir)
    }

    const result = await runMem(["add", "ac", id, "One more"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("LIMIT_EXCEEDED")
  })

  it("sets updated_at on the issue after adding an AC", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const before = new Date().toISOString()
    await runMem(["add", "ac", id, "Must validate email"], testDir)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { updated_at: string } })
      .data
    expect(issue.updated_at).toBeDefined()
    expect(new Date(issue.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
  })
})
