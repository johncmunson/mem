import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

describe("mem add note", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("adds a note to an issue and returns the note_id", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "note", id, "This is a note"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: { note_id: string }
    }
    expect(output.data.note_id).toMatch(/^nt-/)

    // Verify via show
    const show = await runMem(["show", "issue", id], testDir)
    const issue = (
      JSON.parse(show.stdout) as {
        data: {
          notes: { id: string; value: string }[]
        }
      }
    ).data
    expect(issue.notes).toHaveLength(1)
    expect(issue.notes[0]?.value).toBe("This is a note")
  })

  it("adds a note to an epic and returns the note_id", async () => {
    const create = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "note", id, "Epic-level note"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: { note_id: string }
    }
    expect(output.data.note_id).toMatch(/^nt-/)

    // Verify via show
    const show = await runMem(["show", "epic", id], testDir)
    const epic = (
      JSON.parse(show.stdout) as {
        data: {
          notes: { id: string; value: string }[]
        }
      }
    ).data
    expect(epic.notes).toHaveLength(1)
    expect(epic.notes[0]?.value).toBe("Epic-level note")
  })

  it("returns INPUT_ERROR when no arguments are provided", async () => {
    const result = await runMem(["add", "note"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when only one argument is provided", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "note", id], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent entity ID", async () => {
    const result = await runMem(
      ["add", "note", "is-nonexist", "Some note"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns VALIDATION_ERROR for text exceeding 500 characters", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const longText = "a".repeat(501)
    const result = await runMem(["add", "note", id, longText], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns LIMIT_EXCEEDED when entity already has 30 notes", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    for (let i = 0; i < 30; i++) {
      await runMem(["add", "note", id, `Note ${String(i)}`], testDir)
    }

    const result = await runMem(["add", "note", id, "One more"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("LIMIT_EXCEEDED")
  })

  it("sets updated_at on the entity after adding a note", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const before = new Date().toISOString()
    await runMem(["add", "note", id, "A note"], testDir)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { updated_at: string } })
      .data
    expect(issue.updated_at).toBeDefined()
    expect(new Date(issue.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
  })
})
