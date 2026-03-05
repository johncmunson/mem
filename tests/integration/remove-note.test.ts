import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

describe("mem remove note", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("removes a note from an issue", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const addResult = await runMem(
      ["add", "note", id, "A note to remove"],
      testDir,
    )
    const noteId = (
      JSON.parse(addResult.stdout) as { data: { note_id: string } }
    ).data.note_id

    const result = await runMem(["remove", "note", id, noteId], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // Verify note is removed
    const show = await runMem(["show", "issue", id], testDir)
    const issue = (
      JSON.parse(show.stdout) as {
        data: { notes?: { id: string; value: string }[] }
      }
    ).data
    expect(issue.notes ?? []).toHaveLength(0)
  })

  it("removes a note from an epic", async () => {
    const create = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const addResult = await runMem(
      ["add", "note", id, "Epic note to remove"],
      testDir,
    )
    const noteId = (
      JSON.parse(addResult.stdout) as { data: { note_id: string } }
    ).data.note_id

    const result = await runMem(["remove", "note", id, noteId], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // Verify note is removed
    const show = await runMem(["show", "epic", id], testDir)
    const epic = (
      JSON.parse(show.stdout) as {
        data: { notes?: { id: string; value: string }[] }
      }
    ).data
    expect(epic.notes ?? []).toHaveLength(0)
  })

  it("returns INPUT_ERROR when no arguments are provided", async () => {
    const result = await runMem(["remove", "note"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when only one argument is provided", async () => {
    const result = await runMem(["remove", "note", "is-abc12345"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent entity ID", async () => {
    const result = await runMem(
      ["remove", "note", "is-nonexist", "nt-fake"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns ENTRY_NOT_FOUND when note-id is not on entity", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["remove", "note", id, "nt-nonexist"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("ENTRY_NOT_FOUND")
  })

  it("sets updated_at on the entity after removing a note", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const addResult = await runMem(
      ["add", "note", id, "Temporary note"],
      testDir,
    )
    const noteId = (
      JSON.parse(addResult.stdout) as { data: { note_id: string } }
    ).data.note_id

    const before = new Date().toISOString()
    await runMem(["remove", "note", id, noteId], testDir)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { updated_at: string } })
      .data
    expect(issue.updated_at).toBeDefined()
    expect(new Date(issue.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
  })
})
