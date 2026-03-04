import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

describe("mem move", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("moves an issue to an epic", async () => {
    const epicRes = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicRes.stdout) as { data: { id: string } }).data
      .id

    const issueRes = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const issueId = (JSON.parse(issueRes.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["move", issueId, epicId], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // Verify the issue now belongs to the epic
    const show = await runMem(["show", "issue", issueId], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { epic_id: string } })
      .data
    expect(issue.epic_id).toBe(epicId)
  })

  it("returns INPUT_ERROR when no ID is provided", async () => {
    const result = await runMem(["move"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when no epic-id or --unset is provided", async () => {
    const issueRes = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const issueId = (JSON.parse(issueRes.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["move", issueId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent issue", async () => {
    const result = await runMem(["move", "is-nonexist", "ep-nonexist"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns VALIDATION_ERROR when target is an epic not an issue", async () => {
    const epicRes = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicRes.stdout) as { data: { id: string } }).data
      .id

    const result = await runMem(["move", epicId, "ep-something"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent epic target", async () => {
    const issueRes = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const issueId = (JSON.parse(issueRes.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["move", issueId, "ep-nonexist"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns NO_CHANGE when moving to the current epic", async () => {
    const epicRes = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicRes.stdout) as { data: { id: string } }).data
      .id

    const issueRes = await runMem(
      ["create", "issue", "--title", "Test issue", "--epic", epicId],
      testDir,
    )
    const issueId = (JSON.parse(issueRes.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["move", issueId, epicId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("NO_CHANGE")
  })

  it("unsets epic_id with --unset", async () => {
    const epicRes = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicRes.stdout) as { data: { id: string } }).data
      .id

    const issueRes = await runMem(
      ["create", "issue", "--title", "Test issue", "--epic", epicId],
      testDir,
    )
    const issueId = (JSON.parse(issueRes.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["move", issueId, "--unset"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)

    // Verify the issue is now standalone
    const show = await runMem(["show", "issue", issueId], testDir)
    const issue = (
      JSON.parse(show.stdout) as { data: { epic_id: string | null } }
    ).data
    expect(issue.epic_id).toBeNull()
  })

  it("returns NO_CHANGE when --unset on a standalone issue", async () => {
    const issueRes = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const issueId = (JSON.parse(issueRes.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["move", issueId, "--unset"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("NO_CHANGE")
  })

  it("sets updated_at after moving", async () => {
    const epicRes = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicRes.stdout) as { data: { id: string } }).data
      .id

    const issueRes = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const issueId = (JSON.parse(issueRes.stdout) as { data: { id: string } })
      .data.id

    const before = new Date().toISOString()
    await runMem(["move", issueId, epicId], testDir)

    const show = await runMem(["show", "issue", issueId], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { updated_at: string } })
      .data
    expect(issue.updated_at).toBeDefined()
    expect(new Date(issue.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
  })

  it("returns DUPLICATE_TITLE when target epic already has an issue with the same title", async () => {
    const epicRes = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicRes.stdout) as { data: { id: string } }).data
      .id

    // Create an issue already in the epic
    await runMem(
      ["create", "issue", "--title", "Shared title", "--epic", epicId],
      testDir,
    )

    // Create a standalone issue with the same title
    const issueRes = await runMem(
      ["create", "issue", "--title", "Shared title"],
      testDir,
    )
    const issueId = (JSON.parse(issueRes.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["move", issueId, epicId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("DUPLICATE_TITLE")
  })

  it("returns DUPLICATE_TITLE when --unset and a standalone issue has the same title", async () => {
    // Create a standalone issue
    await runMem(["create", "issue", "--title", "Shared title"], testDir)

    // Create an epic and an issue inside it with the same title
    const epicRes = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicRes.stdout) as { data: { id: string } }).data
      .id

    const issueRes = await runMem(
      ["create", "issue", "--title", "Shared title", "--epic", epicId],
      testDir,
    )
    const issueId = (JSON.parse(issueRes.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["move", issueId, "--unset"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("DUPLICATE_TITLE")
  })

  it("allows move when same title exists in a different scope", async () => {
    const epic1Res = await runMem(
      ["create", "epic", "--title", "Epic 1"],
      testDir,
    )
    const epic1Id = (JSON.parse(epic1Res.stdout) as { data: { id: string } })
      .data.id

    const epic2Res = await runMem(
      ["create", "epic", "--title", "Epic 2"],
      testDir,
    )
    const epic2Id = (JSON.parse(epic2Res.stdout) as { data: { id: string } })
      .data.id

    // Create an issue in epic 1
    const issueRes = await runMem(
      ["create", "issue", "--title", "Unique in epic2", "--epic", epic1Id],
      testDir,
    )
    const issueId = (JSON.parse(issueRes.stdout) as { data: { id: string } })
      .data.id

    // Create a standalone issue with the same title (different scope)
    await runMem(["create", "issue", "--title", "Unique in epic2"], testDir)

    // Moving to epic 2 should succeed — no conflict there
    const result = await runMem(["move", issueId, epic2Id], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { success: boolean }
    expect(output.success).toBe(true)
  })

  it("moves an issue from one epic to another", async () => {
    const epic1Res = await runMem(
      ["create", "epic", "--title", "Epic 1"],
      testDir,
    )
    const epic1Id = (JSON.parse(epic1Res.stdout) as { data: { id: string } })
      .data.id

    const epic2Res = await runMem(
      ["create", "epic", "--title", "Epic 2"],
      testDir,
    )
    const epic2Id = (JSON.parse(epic2Res.stdout) as { data: { id: string } })
      .data.id

    const issueRes = await runMem(
      ["create", "issue", "--title", "Test issue", "--epic", epic1Id],
      testDir,
    )
    const issueId = (JSON.parse(issueRes.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["move", issueId, epic2Id], testDir)

    expect(result.exitCode).toBe(0)

    const show = await runMem(["show", "issue", issueId], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { epic_id: string } })
      .data
    expect(issue.epic_id).toBe(epic2Id)
  })
})
