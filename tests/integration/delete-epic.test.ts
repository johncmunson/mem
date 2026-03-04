import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr, writeEntity } from "./helpers.js"

describe("mem delete epic", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("deletes an epic with no child issues and returns empty arrays", async () => {
    const createResult = await runMem(
      ["create", "epic", "--title", "Empty epic"],
      testDir,
    )
    const epicId = (JSON.parse(createResult.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(["delete", "epic", epicId], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      success: boolean
      data: { deleted_issues: string[]; unlinked: string[] }
    }
    expect(output.success).toBe(true)
    expect(output.data.deleted_issues).toEqual([])
    expect(output.data.unlinked).toEqual([])

    // Verify epic is gone
    const listResult = await runMem(["list", "epics"], testDir)
    const listed = JSON.parse(listResult.stdout) as {
      data: { id: string }[]
    }
    expect(listed.data.find((e) => e.id === epicId)).toBeUndefined()
  })

  it("cascade-deletes all child issues", async () => {
    const createEpic = await runMem(
      ["create", "epic", "--title", "Epic with children"],
      testDir,
    )
    const epicId = (JSON.parse(createEpic.stdout) as { data: { id: string } })
      .data.id

    // Create two child issues
    const createA = await runMem(
      ["create", "issue", "--title", "Child A", "--epic", epicId],
      testDir,
    )
    const idA = (JSON.parse(createA.stdout) as { data: { id: string } }).data.id

    const createB = await runMem(
      ["create", "issue", "--title", "Child B", "--epic", epicId],
      testDir,
    )
    const idB = (JSON.parse(createB.stdout) as { data: { id: string } }).data.id

    // Create a standalone issue (should survive)
    const createC = await runMem(
      ["create", "issue", "--title", "Standalone"],
      testDir,
    )
    const idC = (JSON.parse(createC.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["delete", "epic", epicId], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      success: boolean
      data: { deleted_issues: string[]; unlinked: string[] }
    }
    expect(output.success).toBe(true)
    expect(output.data.deleted_issues).toHaveLength(2)
    expect(output.data.deleted_issues).toContain(idA)
    expect(output.data.deleted_issues).toContain(idB)

    // Verify child issues are gone, standalone survives
    const listResult = await runMem(["list", "issues"], testDir)
    const issues = (JSON.parse(listResult.stdout) as { data: { id: string }[] })
      .data
    expect(issues.find((i) => i.id === idA)).toBeUndefined()
    expect(issues.find((i) => i.id === idB)).toBeUndefined()
    expect(issues.find((i) => i.id === idC)).toBeDefined()
  })

  it("cleans up blocked_by references pointing to deleted child issues", async () => {
    const createEpic = await runMem(
      ["create", "epic", "--title", "Epic"],
      testDir,
    )
    const epicId = (JSON.parse(createEpic.stdout) as { data: { id: string } })
      .data.id

    // Create a child issue
    const createChild = await runMem(
      ["create", "issue", "--title", "Child issue", "--epic", epicId],
      testDir,
    )
    const childId = (JSON.parse(createChild.stdout) as { data: { id: string } })
      .data.id

    // Create a surviving issue blocked by the child
    const survivorId = "is-survivor1"
    await writeEntity(testDir, {
      type: "issue",
      id: survivorId,
      title: "Survivor blocked by child",
      status: "backlog",
      priority: 4,
      blocked_by: [childId],
      created_at: new Date().toISOString(),
    })

    const result = await runMem(["delete", "epic", epicId], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      success: boolean
      data: { deleted_issues: string[]; unlinked: string[] }
    }
    expect(output.data.deleted_issues).toContain(childId)
    expect(output.data.unlinked).toContain(survivorId)

    // Verify survivor's blocked_by is cleaned up
    const showSurvivor = await runMem(["show", "issue", survivorId], testDir)
    const survivor = (
      JSON.parse(showSurvivor.stdout) as {
        data: { blocked_by: string[] }
      }
    ).data
    expect(survivor.blocked_by).toEqual([])
  })

  it("cleans up related_to references pointing to deleted child issues", async () => {
    const createEpic = await runMem(
      ["create", "epic", "--title", "Epic"],
      testDir,
    )
    const epicId = (JSON.parse(createEpic.stdout) as { data: { id: string } })
      .data.id

    // Create a child issue
    const createChild = await runMem(
      ["create", "issue", "--title", "Child issue", "--epic", epicId],
      testDir,
    )
    const childId = (JSON.parse(createChild.stdout) as { data: { id: string } })
      .data.id

    // Create a surviving issue related to the child
    const survivorId = "is-survivor2"
    await writeEntity(testDir, {
      type: "issue",
      id: survivorId,
      title: "Survivor related to child",
      status: "backlog",
      priority: 4,
      related_to: [childId],
      created_at: new Date().toISOString(),
    })

    const result = await runMem(["delete", "epic", epicId], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      success: boolean
      data: { deleted_issues: string[]; unlinked: string[] }
    }
    expect(output.data.unlinked).toContain(survivorId)

    // Verify survivor's related_to is cleaned up
    const showSurvivor = await runMem(["show", "issue", survivorId], testDir)
    const survivor = (
      JSON.parse(showSurvivor.stdout) as {
        data: { related_to: string[] }
      }
    ).data
    expect(survivor.related_to).toEqual([])
  })

  it("cleans up references across multiple surviving issues", async () => {
    const createEpic = await runMem(
      ["create", "epic", "--title", "Epic"],
      testDir,
    )
    const epicId = (JSON.parse(createEpic.stdout) as { data: { id: string } })
      .data.id

    // Create two child issues
    const createChildA = await runMem(
      ["create", "issue", "--title", "Child A", "--epic", epicId],
      testDir,
    )
    const childA = (JSON.parse(createChildA.stdout) as { data: { id: string } })
      .data.id

    const createChildB = await runMem(
      ["create", "issue", "--title", "Child B", "--epic", epicId],
      testDir,
    )
    const childB = (JSON.parse(createChildB.stdout) as { data: { id: string } })
      .data.id

    // Survivor X blocked by child A
    const idX = "is-survivorx"
    await writeEntity(testDir, {
      type: "issue",
      id: idX,
      title: "Survivor X",
      status: "backlog",
      priority: 4,
      blocked_by: [childA],
      created_at: new Date().toISOString(),
    })

    // Survivor Y related to child B
    const idY = "is-survivory"
    await writeEntity(testDir, {
      type: "issue",
      id: idY,
      title: "Survivor Y",
      status: "backlog",
      priority: 4,
      related_to: [childB],
      created_at: new Date().toISOString(),
    })

    const result = await runMem(["delete", "epic", epicId], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      success: boolean
      data: { deleted_issues: string[]; unlinked: string[] }
    }
    expect(output.data.deleted_issues).toHaveLength(2)
    expect(output.data.unlinked).toHaveLength(2)
    expect(output.data.unlinked).toContain(idX)
    expect(output.data.unlinked).toContain(idY)
  })

  it("returns INPUT_ERROR when no ID argument is provided", async () => {
    const result = await runMem(["delete", "epic"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent epic", async () => {
    const result = await runMem(["delete", "epic", "ep-nonexistent"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns REFERENCE_NOT_FOUND when ID is an issue, not an epic", async () => {
    const createResult = await runMem(
      ["create", "issue", "--title", "An issue"],
      testDir,
    )
    const issueId = (
      JSON.parse(createResult.stdout) as { data: { id: string } }
    ).data.id

    const result = await runMem(["delete", "epic", issueId], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns NOT_INITIALIZED when .mem/ does not exist", async () => {
    const freshDir = await mkdtemp(join(tmpdir(), "mem-noinit-"))
    try {
      const result = await runMem(["delete", "epic", "ep-abc"], freshDir)
      expect(result.exitCode).not.toBe(0)
      const err = parseStderr(result.stderr)
      expect(err.error).toBe("NOT_INITIALIZED")
    } finally {
      await rm(freshDir, { recursive: true, force: true })
    }
  })
})
