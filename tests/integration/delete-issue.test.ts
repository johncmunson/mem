import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm, appendFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

function writeEntity(testDir: string, entity: Record<string, unknown>) {
  return appendFile(
    join(testDir, ".mem", "issues.jsonl"),
    JSON.stringify(entity) + "\n",
  )
}

describe("mem delete issue", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("returns INPUT_ERROR when no ID argument is provided", async () => {
    const result = await runMem(["delete", "issue"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent issue", async () => {
    const result = await runMem(["delete", "issue", "is-nonexistent"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("cleans up blocked_by references on other issues", async () => {
    // Create issue A (the one to delete)
    const createA = await runMem(
      ["create", "issue", "--title", "Blocker issue"],
      testDir,
    )
    const idA = (JSON.parse(createA.stdout) as { data: { id: string } }).data.id

    // Create issue B that is blocked by A (write directly)
    const idB = "is-blocked01"
    await writeEntity(testDir, {
      type: "issue",
      id: idB,
      title: "Blocked issue",
      status: "backlog",
      priority: 4,
      blocked_by: [idA],
      created_at: new Date().toISOString(),
    })

    // Delete A
    const result = await runMem(["delete", "issue", idA], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      success: boolean
      data: { unlinked: string[] }
    }
    expect(output.success).toBe(true)
    expect(output.data.unlinked).toContain(idB)

    // Verify B's blocked_by no longer references A
    const showB = await runMem(["show", "issue", idB], testDir)
    const issueB = (
      JSON.parse(showB.stdout) as { data: { blocked_by: string[] } }
    ).data
    expect(issueB.blocked_by).toEqual([])
  })

  it("cleans up related_to references on other issues", async () => {
    // Create issue A (the one to delete)
    const createA = await runMem(
      ["create", "issue", "--title", "Related source"],
      testDir,
    )
    const idA = (JSON.parse(createA.stdout) as { data: { id: string } }).data.id

    // Create issue B with related_to pointing to A
    const idB = "is-related01"
    await writeEntity(testDir, {
      type: "issue",
      id: idB,
      title: "Related issue",
      status: "backlog",
      priority: 4,
      related_to: [idA],
      created_at: new Date().toISOString(),
    })

    // Delete A
    const result = await runMem(["delete", "issue", idA], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      success: boolean
      data: { unlinked: string[] }
    }
    expect(output.data.unlinked).toContain(idB)

    // Verify B's related_to no longer references A
    const showB = await runMem(["show", "issue", idB], testDir)
    const issueB = (
      JSON.parse(showB.stdout) as { data: { related_to: string[] } }
    ).data
    expect(issueB.related_to).toEqual([])
  })

  it("cleans up both blocked_by and related_to across multiple issues", async () => {
    // Create issue A (the one to delete)
    const createA = await runMem(
      ["create", "issue", "--title", "Central issue"],
      testDir,
    )
    const idA = (JSON.parse(createA.stdout) as { data: { id: string } }).data.id

    // B is blocked by A
    const idB = "is-blockedby"
    await writeEntity(testDir, {
      type: "issue",
      id: idB,
      title: "Blocked by A",
      status: "backlog",
      priority: 4,
      blocked_by: [idA],
      created_at: new Date().toISOString(),
    })

    // C is related to A
    const idC = "is-relatedto"
    await writeEntity(testDir, {
      type: "issue",
      id: idC,
      title: "Related to A",
      status: "backlog",
      priority: 4,
      related_to: [idA],
      created_at: new Date().toISOString(),
    })

    // Delete A
    const result = await runMem(["delete", "issue", idA], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      success: boolean
      data: { unlinked: string[] }
    }
    expect(output.data.unlinked).toHaveLength(2)
    expect(output.data.unlinked).toContain(idB)
    expect(output.data.unlinked).toContain(idC)
  })

  it("deletes a standalone issue and returns success with empty unlinked", async () => {
    const createResult = await runMem(
      ["create", "issue", "--title", "To be deleted"],
      testDir,
    )
    const issueId = (
      JSON.parse(createResult.stdout) as { data: { id: string } }
    ).data.id

    const result = await runMem(["delete", "issue", issueId], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      success: boolean
      data: { unlinked: string[] }
    }
    expect(output.success).toBe(true)
    expect(output.data.unlinked).toEqual([])

    // Verify issue is gone
    const listResult = await runMem(["list", "issues"], testDir)
    const listed = JSON.parse(listResult.stdout) as {
      data: { id: string }[]
    }
    expect(listed.data.find((i) => i.id === issueId)).toBeUndefined()
  })

  it("returns UNKNOWN_COMMAND for unknown delete subcommand", async () => {
    const result = await runMem(["delete", "bogus", "is-abc"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("UNKNOWN_COMMAND")
  })

  it("returns REFERENCE_NOT_FOUND when ID is an epic, not an issue", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "My epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicResult.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["delete", "issue", epicId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns NOT_INITIALIZED when .mem/ does not exist", async () => {
    const freshDir = await mkdtemp(join(tmpdir(), "mem-noinit-"))
    try {
      const result = await runMem(["delete", "issue", "is-abc"], freshDir)
      expect(result.exitCode).not.toBe(0)
      const err = parseStderr(result.stderr)
      expect(err.error).toBe("NOT_INITIALIZED")
    } finally {
      await rm(freshDir, { recursive: true, force: true })
    }
  })
})
