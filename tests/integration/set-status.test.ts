import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr, writeEntity } from "./helpers.js"

describe("mem set status", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("sets status on an issue", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["set", "status", id, "in_progress"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // Verify the status was updated
    const show = await runMem(["show", "issue", id], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { status: string } }).data
    expect(issue.status).toBe("in_progress")
  })

  it("returns INPUT_ERROR when no ID is provided", async () => {
    const result = await runMem(["set", "status"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when no status value is provided", async () => {
    const result = await runMem(["set", "status", "is-abc12345"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent ID", async () => {
    const result = await runMem(
      ["set", "status", "is-nonexist", "in_progress"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns VALIDATION_ERROR for an invalid status name", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["set", "status", id, "nonexistent"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR when setting status on an epic", async () => {
    const create = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["set", "status", id, "in_progress"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns NO_CHANGE when setting status to the current value", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    // Default status is "backlog"
    const result = await runMem(["set", "status", id, "backlog"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("NO_CHANGE")
  })

  it("sets closed_at when transitioning to a terminal status", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const before = new Date().toISOString()
    await runMem(["set", "status", id, "closed"], testDir)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (
      JSON.parse(show.stdout) as {
        data: { status: string; closed_at: string }
      }
    ).data
    expect(issue.status).toBe("closed")
    expect(issue.closed_at).toBeDefined()
    expect(new Date(issue.closed_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
  })

  it("removes closed_at when transitioning from a terminal status", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    // Move to terminal
    await runMem(["set", "status", id, "closed"], testDir)

    // Verify closed_at is set
    const showClosed = await runMem(["show", "issue", id], testDir)
    const closedIssue = (
      JSON.parse(showClosed.stdout) as {
        data: { closed_at?: string }
      }
    ).data
    expect(closedIssue.closed_at).toBeDefined()

    // Move back to non-terminal
    await runMem(["set", "status", id, "backlog"], testDir)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (
      JSON.parse(show.stdout) as {
        data: { status: string; closed_at?: string }
      }
    ).data
    expect(issue.status).toBe("backlog")
    expect(issue.closed_at).toBeNull()
  })

  it("returns BLOCKED when enforce_blockers prevents transition due to unresolved blockers", async () => {
    // Create a blocker issue (stays in backlog — non-terminal)
    await writeEntity(testDir, {
      type: "issue",
      id: "is-blocker1",
      title: "Blocker issue",
      status: "backlog",
      priority: 4,
      created_at: new Date().toISOString(),
    })

    // Create the blocked issue with blocked_by reference
    await writeEntity(testDir, {
      type: "issue",
      id: "is-blocked1",
      title: "Blocked issue",
      status: "backlog",
      priority: 4,
      blocked_by: ["is-blocker1"],
      created_at: new Date().toISOString(),
    })

    // Default config has enforce_blockers: ["in_progress", "review", "closed"]
    // Trying to move to in_progress should be blocked
    const result = await runMem(
      ["set", "status", "is-blocked1", "in_progress"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("BLOCKED")
  })

  it("allows transition to enforced status when all blockers are resolved (terminal)", async () => {
    // Create a blocker issue that is already in a terminal status
    await writeEntity(testDir, {
      type: "issue",
      id: "is-resolved1",
      title: "Resolved blocker",
      status: "closed",
      priority: 4,
      closed_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    })

    // Create the blocked issue
    await writeEntity(testDir, {
      type: "issue",
      id: "is-ready1",
      title: "Ready issue",
      status: "backlog",
      priority: 4,
      blocked_by: ["is-resolved1"],
      created_at: new Date().toISOString(),
    })

    // Should succeed because the blocker is resolved
    const result = await runMem(
      ["set", "status", "is-ready1", "in_progress"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)
  })

  it("allows transition to enforced status when enforce_blockers is absent", async () => {
    // Remove enforce_blockers from config
    const { readFile, writeFile } = await import("node:fs/promises")
    const configPath = join(testDir, ".mem", "config.json")
    const config = JSON.parse(await readFile(configPath, "utf-8")) as Record<
      string,
      unknown
    >
    delete config.enforce_blockers
    await writeFile(configPath, JSON.stringify(config, null, 2) + "\n")

    // Create a blocker issue (non-terminal)
    await writeEntity(testDir, {
      type: "issue",
      id: "is-blocker2",
      title: "Blocker issue",
      status: "backlog",
      priority: 4,
      created_at: new Date().toISOString(),
    })

    // Create the blocked issue
    await writeEntity(testDir, {
      type: "issue",
      id: "is-blocked2",
      title: "Blocked issue",
      status: "backlog",
      priority: 4,
      blocked_by: ["is-blocker2"],
      created_at: new Date().toISOString(),
    })

    // Should succeed — blockers are advisory when enforce_blockers is absent
    const result = await runMem(
      ["set", "status", "is-blocked2", "in_progress"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)
  })

  it("sets updated_at after status change", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const before = new Date().toISOString()
    await runMem(["set", "status", id, "in_progress"], testDir)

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
})
