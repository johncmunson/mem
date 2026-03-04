import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm, appendFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

interface IssueListItem {
  id: string
  title: string
  description: string | null
  epic_id: string | null
  status: string
  priority: number
  counts: { labels: number; notes: number; acceptance_criteria: number }
}

function writeEntity(testDir: string, entity: Record<string, unknown>) {
  return appendFile(
    join(testDir, ".mem", "issues.jsonl"),
    JSON.stringify(entity) + "\n",
  )
}

describe("mem show issue", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("returns the complete state of an issue", async () => {
    const createResult = await runMem(
      [
        "create",
        "issue",
        "--title",
        "Auth middleware",
        "--description",
        "Add JWT validation",
        "--priority",
        "2",
      ],
      testDir,
    )
    const issueId = (
      JSON.parse(createResult.stdout) as { data: { id: string } }
    ).data.id

    const result = await runMem(["show", "issue", issueId], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: Record<string, unknown>
    }
    const issue = output.data
    expect(issue.type).toBe("issue")
    expect(issue.id).toBe(issueId)
    expect(issue.title).toBe("Auth middleware")
    expect(issue.description).toBe("Add JWT validation")
    expect(issue.status).toBe("backlog")
    expect(issue.priority).toBe(2)
    expect(issue.epic_id).toBeNull()
    expect(issue.labels).toEqual([])
    expect(issue.notes).toEqual([])
    expect(issue.acceptance_criteria).toEqual([])
    expect(issue.blocked_by).toEqual([])
    expect(issue.related_to).toEqual([])
    expect(issue.created_at).toEqual(expect.any(String))
    expect(issue.updated_at).toBeNull()
    expect(issue.closed_at).toBeNull()
    // No relationship keys when flags not provided
    expect(issue).not.toHaveProperty("blockers")
    expect(issue).not.toHaveProperty("blocking")
    expect(issue).not.toHaveProperty("relations")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent issue", async () => {
    const result = await runMem(["show", "issue", "is-nonexistent"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("includes blockers when --blockers flag is provided", async () => {
    // Create the blocker issue via CLI
    const blockerResult = await runMem(
      ["create", "issue", "--title", "Set up JWT keys", "--priority", "1"],
      testDir,
    )
    const blockerId = (
      JSON.parse(blockerResult.stdout) as { data: { id: string } }
    ).data.id

    // Write the blocked issue directly with blocked_by set
    const blockedId = "is-blocked01"
    await writeEntity(testDir, {
      type: "issue",
      id: blockedId,
      title: "Implement auth middleware",
      status: "backlog",
      priority: 2,
      blocked_by: [blockerId],
      created_at: new Date().toISOString(),
    })

    const result = await runMem(
      ["show", "issue", blockedId, "--blockers"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: Record<string, unknown> & { blockers: IssueListItem[] }
    }
    expect(output.data.blockers).toHaveLength(1)
    expect(output.data.blockers[0]?.id).toBe(blockerId)
    expect(output.data.blockers[0]?.title).toBe("Set up JWT keys")
    expect(output.data.blockers[0]?.counts).toEqual({
      labels: 0,
      notes: 0,
      acceptance_criteria: 0,
    })
    // The issue's own blocked_by should still show the raw IDs
    expect(output.data.blocked_by).toEqual([blockerId])
  })

  it("includes blocking issues when --blocking flag is provided", async () => {
    // Create the issue that will be looked up
    const targetResult = await runMem(
      ["create", "issue", "--title", "Set up JWT keys"],
      testDir,
    )
    const targetId = (
      JSON.parse(targetResult.stdout) as { data: { id: string } }
    ).data.id

    // Write an issue that is blocked by the target
    await writeEntity(testDir, {
      type: "issue",
      id: "is-depends01",
      title: "Auth middleware",
      status: "backlog",
      priority: 2,
      blocked_by: [targetId],
      created_at: new Date().toISOString(),
    })

    const result = await runMem(
      ["show", "issue", targetId, "--blocking"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: Record<string, unknown> & { blocking: IssueListItem[] }
    }
    expect(output.data.blocking).toHaveLength(1)
    expect(output.data.blocking[0]?.id).toBe("is-depends01")
    expect(output.data.blocking[0]?.title).toBe("Auth middleware")
  })

  it("includes relations when --relations flag is provided", async () => {
    // Create the related issue via CLI
    const relatedResult = await runMem(
      ["create", "issue", "--title", "Related feature"],
      testDir,
    )
    const relatedId = (
      JSON.parse(relatedResult.stdout) as { data: { id: string } }
    ).data.id

    // Write the main issue with related_to set
    const mainId = "is-main0001"
    await writeEntity(testDir, {
      type: "issue",
      id: mainId,
      title: "Main issue",
      status: "backlog",
      priority: 3,
      related_to: [relatedId],
      created_at: new Date().toISOString(),
    })

    const result = await runMem(
      ["show", "issue", mainId, "--relations"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: Record<string, unknown> & { relations: IssueListItem[] }
    }
    expect(output.data.relations).toHaveLength(1)
    expect(output.data.relations[0]?.id).toBe(relatedId)
    expect(output.data.relations[0]?.title).toBe("Related feature")
  })

  it("includes multiple relationship types when multiple flags are provided", async () => {
    const blockerResult = await runMem(
      ["create", "issue", "--title", "Blocker issue"],
      testDir,
    )
    const blockerId = (
      JSON.parse(blockerResult.stdout) as { data: { id: string } }
    ).data.id

    const relatedResult = await runMem(
      ["create", "issue", "--title", "Related issue"],
      testDir,
    )
    const relatedId = (
      JSON.parse(relatedResult.stdout) as { data: { id: string } }
    ).data.id

    const mainId = "is-main0002"
    await writeEntity(testDir, {
      type: "issue",
      id: mainId,
      title: "Complex issue",
      status: "in_progress",
      priority: 1,
      blocked_by: [blockerId],
      related_to: [relatedId],
      created_at: new Date().toISOString(),
    })

    const result = await runMem(
      ["show", "issue", mainId, "--blockers", "--relations"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: Record<string, unknown> & {
        blockers: IssueListItem[]
        relations: IssueListItem[]
      }
    }
    expect(output.data.blockers).toHaveLength(1)
    expect(output.data.blockers[0]?.id).toBe(blockerId)
    expect(output.data.relations).toHaveLength(1)
    expect(output.data.relations[0]?.id).toBe(relatedId)
    // --blocking was not passed, so no blocking key
    expect(output.data).not.toHaveProperty("blocking")
  })

  it("returns empty arrays for relationship flags when no relationships exist", async () => {
    const createResult = await runMem(
      ["create", "issue", "--title", "Lonely issue"],
      testDir,
    )
    const issueId = (
      JSON.parse(createResult.stdout) as { data: { id: string } }
    ).data.id

    const result = await runMem(
      ["show", "issue", issueId, "--blockers", "--blocking", "--relations"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: Record<string, unknown> & {
        blockers: IssueListItem[]
        blocking: IssueListItem[]
        relations: IssueListItem[]
      }
    }
    expect(output.data.blockers).toEqual([])
    expect(output.data.blocking).toEqual([])
    expect(output.data.relations).toEqual([])
  })

  it("returns REFERENCE_NOT_FOUND when ID is an epic, not an issue", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "My epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicResult.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["show", "issue", epicId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns INPUT_ERROR when no ID argument is provided", async () => {
    const result = await runMem(["show", "issue"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns NOT_INITIALIZED when .mem/ does not exist", async () => {
    const freshDir = await mkdtemp(join(tmpdir(), "mem-noinit-"))
    try {
      const result = await runMem(["show", "issue", "is-abc"], freshDir)
      expect(result.exitCode).not.toBe(0)
      const err = parseStderr(result.stderr)
      expect(err.error).toBe("NOT_INITIALIZED")
    } finally {
      await rm(freshDir, { recursive: true, force: true })
    }
  })

  it("returns UNKNOWN_COMMAND for unknown show subcommand", async () => {
    const result = await runMem(["show", "bogus", "is-abc"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("UNKNOWN_COMMAND")
  })
})
