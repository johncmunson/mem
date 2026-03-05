import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

describe("mem update note", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("updates the text of a note on an issue", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const addResult = await runMem(
      ["add", "note", id, "Old note text"],
      testDir,
    )
    const noteId = (
      JSON.parse(addResult.stdout) as { data: { note_id: string } }
    ).data.note_id

    const result = await runMem(
      ["update", "note", id, noteId, "New note text"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // Verify via show
    const show = await runMem(["show", "issue", id], testDir)
    const issue = (
      JSON.parse(show.stdout) as {
        data: { notes: { id: string; value: string }[] }
      }
    ).data
    const note = issue.notes.find((n) => n.id === noteId)
    expect(note?.value).toBe("New note text")
  })

  it("updates the text of a note on an epic", async () => {
    const create = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const addResult = await runMem(
      ["add", "note", id, "Old epic note"],
      testDir,
    )
    const noteId = (
      JSON.parse(addResult.stdout) as { data: { note_id: string } }
    ).data.note_id

    const result = await runMem(
      ["update", "note", id, noteId, "New epic note"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // Verify via show
    const show = await runMem(["show", "epic", id], testDir)
    const epic = (
      JSON.parse(show.stdout) as {
        data: { notes: { id: string; value: string }[] }
      }
    ).data
    const note = epic.notes.find((n) => n.id === noteId)
    expect(note?.value).toBe("New epic note")
  })

  it("returns INPUT_ERROR when no arguments are provided", async () => {
    const result = await runMem(["update", "note"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when only one argument is provided", async () => {
    const result = await runMem(["update", "note", "is-abc12345"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when only two arguments are provided", async () => {
    const result = await runMem(
      ["update", "note", "is-abc12345", "nt-fake"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent entity ID", async () => {
    const result = await runMem(
      ["update", "note", "is-nonexist", "nt-fake", "New text"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns ENTRY_NOT_FOUND when note-id is not on entity", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(
      ["update", "note", id, "nt-nonexist", "New text"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("ENTRY_NOT_FOUND")
  })

  it("returns NO_CHANGE when new text is identical to current text", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const addResult = await runMem(["add", "note", id, "Same text"], testDir)
    const noteId = (
      JSON.parse(addResult.stdout) as { data: { note_id: string } }
    ).data.note_id

    const result = await runMem(
      ["update", "note", id, noteId, "Same text"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("NO_CHANGE")
  })

  it("returns VALIDATION_ERROR for text exceeding 500 characters", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const addResult = await runMem(
      ["add", "note", id, "Original text"],
      testDir,
    )
    const noteId = (
      JSON.parse(addResult.stdout) as { data: { note_id: string } }
    ).data.note_id

    const longText = "a".repeat(501)
    const result = await runMem(
      ["update", "note", id, noteId, longText],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("sets updated_at on the entity after updating a note", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const addResult = await runMem(
      ["add", "note", id, "Original text"],
      testDir,
    )
    const noteId = (
      JSON.parse(addResult.stdout) as { data: { note_id: string } }
    ).data.note_id

    const before = new Date().toISOString()
    await runMem(["update", "note", id, noteId, "Updated text"], testDir)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { updated_at: string } })
      .data
    expect(issue.updated_at).toBeDefined()
    expect(new Date(issue.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
  })
})
