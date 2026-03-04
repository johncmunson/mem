import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { execFile } from "node:child_process"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

const CLI_PATH = join(import.meta.dirname, "../../dist/index.js")

async function runMem(
  args: string[],
  cwd: string,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(
      "node",
      [CLI_PATH, ...args],
      { cwd },
    )
    return { stdout, stderr, exitCode: 0 }
  } catch (err) {
    const e = err as { stdout: string; stderr: string; code: number }
    return { stdout: e.stdout, stderr: e.stderr, exitCode: e.code }
  }
}

function parseStderr(stderr: string): { error: string; message: string } {
  const lines = stderr.split("\n")
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim() ?? ""
    if (line.startsWith("{")) {
      return JSON.parse(line) as { error: string; message: string }
    }
  }
  throw new Error(`No JSON found in stderr: ${stderr}`)
}

interface IssueSummary {
  total: number
  by_status: Record<string, number>
  all_terminal: boolean
}

interface EpicListItem {
  id: string
  title: string
  description: string | null
  issue_summary: IssueSummary
}

function getEpicId(stdout: string): string {
  return (JSON.parse(stdout) as { data: { id: string } }).data.id
}

describe("mem list epics", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("returns empty array when no epics exist", async () => {
    const result = await runMem(["list", "epics"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    expect(output.data).toEqual([])
  })

  it("returns epic with correct shape and empty issue_summary", async () => {
    await runMem(
      ["create", "epic", "--title", "Auth overhaul", "--description", "Revamp auth"],
      testDir,
    )

    const result = await runMem(["list", "epics"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    expect(output.data).toHaveLength(1)

    const item = output.data.at(0)
    expect(item?.id).toMatch(/^ep-/)
    expect(item?.title).toBe("Auth overhaul")
    expect(item?.description).toBe("Revamp auth")
    expect(item?.issue_summary).toEqual({
      total: 0,
      by_status: {},
      all_terminal: true,
    })
  })

  it("computes issue_summary with child issues", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "My epic"],
      testDir,
    )
    const epicId = getEpicId(epicResult.stdout)

    await runMem(
      ["create", "issue", "--title", "Issue A", "--epic", epicId, "--status", "backlog"],
      testDir,
    )
    await runMem(
      ["create", "issue", "--title", "Issue B", "--epic", epicId, "--status", "in_progress"],
      testDir,
    )
    await runMem(
      ["create", "issue", "--title", "Issue C", "--epic", epicId, "--status", "backlog"],
      testDir,
    )

    const result = await runMem(["list", "epics"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    const item = output.data.at(0)
    expect(item?.issue_summary.total).toBe(3)
    expect(item?.issue_summary.by_status).toEqual({ backlog: 2, in_progress: 1 })
    expect(item?.issue_summary.all_terminal).toBe(false)
  })

  it("sets all_terminal true when all child issues are terminal", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "Done epic"],
      testDir,
    )
    const epicId = getEpicId(epicResult.stdout)

    await runMem(
      ["create", "issue", "--title", "Done issue", "--epic", epicId, "--status", "closed"],
      testDir,
    )
    await runMem(
      ["create", "issue", "--title", "Wont fix", "--epic", epicId, "--status", "wont_fix"],
      testDir,
    )

    const result = await runMem(["list", "epics"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    const item = output.data.at(0)
    expect(item?.issue_summary.total).toBe(2)
    expect(item?.issue_summary.all_terminal).toBe(true)
  })

  it("does not count standalone issues in epic issue_summary", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "My epic"],
      testDir,
    )
    const epicId = getEpicId(epicResult.stdout)

    await runMem(
      ["create", "issue", "--title", "In epic", "--epic", epicId],
      testDir,
    )
    await runMem(
      ["create", "issue", "--title", "Standalone"],
      testDir,
    )

    const result = await runMem(["list", "epics"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    expect(output.data.at(0)?.issue_summary.total).toBe(1)
  })

  it("returns null for absent description", async () => {
    await runMem(["create", "epic", "--title", "No desc"], testDir)

    const result = await runMem(["list", "epics"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    expect(output.data.at(0)?.description).toBeNull()
  })

  // --- State filtering ---

  it("filters by --empty (epics with no child issues)", async () => {
    await runMem(["create", "epic", "--title", "Empty epic"], testDir)
    await runMem(["create", "epic", "--title", "Non-empty epic"], testDir)

    const epic3Result = await runMem(
      ["create", "epic", "--title", "Also non-empty"],
      testDir,
    )
    const epicId2 = getEpicId(epic3Result.stdout)

    await runMem(
      ["create", "issue", "--title", "Issue 1", "--epic", epicId2],
      testDir,
    )

    const result = await runMem(["list", "epics", "--empty"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    expect(output.data).toHaveLength(2)
    const titles = output.data.map((e) => e.title).sort()
    expect(titles).toEqual(["Empty epic", "Non-empty epic"])
  })

  it("filters by --open (epics with non-terminal issues or empty)", async () => {
    // Epic 1: empty (included by --open)
    await runMem(["create", "epic", "--title", "Empty epic"], testDir)

    // Epic 2: has non-terminal issue (included)
    const epic2Result = await runMem(
      ["create", "epic", "--title", "Open epic"],
      testDir,
    )
    const epic2Id = getEpicId(epic2Result.stdout)
    await runMem(
      ["create", "issue", "--title", "WIP", "--epic", epic2Id, "--status", "in_progress"],
      testDir,
    )

    // Epic 3: all terminal (excluded)
    const epic3Result = await runMem(
      ["create", "epic", "--title", "Closed epic"],
      testDir,
    )
    const epic3Id = getEpicId(epic3Result.stdout)
    await runMem(
      ["create", "issue", "--title", "Done", "--epic", epic3Id, "--status", "closed"],
      testDir,
    )

    const result = await runMem(["list", "epics", "--open"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    expect(output.data).toHaveLength(2)
    const titles = output.data.map((e) => e.title).sort()
    expect(titles).toEqual(["Empty epic", "Open epic"])
  })

  it("filters by --closed (epics with all terminal issues, excludes empty)", async () => {
    // Epic 1: empty (excluded by --closed)
    await runMem(["create", "epic", "--title", "Empty epic"], testDir)

    // Epic 2: has non-terminal issue (excluded)
    const epic2Result = await runMem(
      ["create", "epic", "--title", "Open epic"],
      testDir,
    )
    const epic2Id = getEpicId(epic2Result.stdout)
    await runMem(
      ["create", "issue", "--title", "WIP", "--epic", epic2Id, "--status", "in_progress"],
      testDir,
    )

    // Epic 3: all terminal (included)
    const epic3Result = await runMem(
      ["create", "epic", "--title", "Closed epic"],
      testDir,
    )
    const epic3Id = getEpicId(epic3Result.stdout)
    await runMem(
      ["create", "issue", "--title", "Done", "--epic", epic3Id, "--status", "closed"],
      testDir,
    )

    const result = await runMem(["list", "epics", "--closed"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data.at(0)?.title).toBe("Closed epic")
  })

  // --- Sorting ---

  it("default sort is created_at descending (newest first)", async () => {
    await runMem(["create", "epic", "--title", "First"], testDir)
    await runMem(["create", "epic", "--title", "Second"], testDir)
    await runMem(["create", "epic", "--title", "Third"], testDir)

    const result = await runMem(["list", "epics"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    expect(output.data.map((e) => e.title)).toEqual(["Third", "Second", "First"])
  })

  it("sorts by title ascending with --asc", async () => {
    await runMem(["create", "epic", "--title", "Banana"], testDir)
    await runMem(["create", "epic", "--title", "Apple"], testDir)
    await runMem(["create", "epic", "--title", "Cherry"], testDir)

    const result = await runMem(
      ["list", "epics", "--sort", "title", "--asc"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    expect(output.data.map((e) => e.title)).toEqual(["Apple", "Banana", "Cherry"])
  })

  it("sorts by title descending by default", async () => {
    await runMem(["create", "epic", "--title", "Banana"], testDir)
    await runMem(["create", "epic", "--title", "Apple"], testDir)
    await runMem(["create", "epic", "--title", "Cherry"], testDir)

    const result = await runMem(
      ["list", "epics", "--sort", "title"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    expect(output.data.map((e) => e.title)).toEqual(["Cherry", "Banana", "Apple"])
  })

  // --- Limit ---

  it("limits results with --limit", async () => {
    await runMem(["create", "epic", "--title", "A"], testDir)
    await runMem(["create", "epic", "--title", "B"], testDir)
    await runMem(["create", "epic", "--title", "C"], testDir)

    const result = await runMem(
      ["list", "epics", "--limit", "2"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    expect(output.data).toHaveLength(2)
  })

  // --- Error cases ---

  it("returns INPUT_ERROR when --open and --closed are combined", async () => {
    const result = await runMem(
      ["list", "epics", "--open", "--closed"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when --asc and --desc are combined", async () => {
    const result = await runMem(
      ["list", "epics", "--asc", "--desc"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns VALIDATION_ERROR for invalid --sort field", async () => {
    const result = await runMem(
      ["list", "epics", "--sort", "priority"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR for non-positive --limit", async () => {
    const result = await runMem(
      ["list", "epics", "--limit", "0"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns LABEL_NOT_ALLOWED for unconfigured label when labels are configured", async () => {
    const result = await runMem(
      ["list", "epics", "--label", "nonexistent"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("LABEL_NOT_ALLOWED")
  })

  it("returns NOT_INITIALIZED when .mem/ does not exist", async () => {
    const freshDir = await mkdtemp(join(tmpdir(), "mem-noinit-"))
    try {
      const result = await runMem(["list", "epics"], freshDir)
      expect(result.exitCode).not.toBe(0)
      const err = parseStderr(result.stderr)
      expect(err.error).toBe("NOT_INITIALIZED")
    } finally {
      await rm(freshDir, { recursive: true, force: true })
    }
  })

  // --- Label filtering ---

  it("filters by --label", async () => {
    const { writeFile, readFile } = await import("node:fs/promises")

    const epicResult = await runMem(
      ["create", "epic", "--title", "Labeled epic"],
      testDir,
    )
    const epicId = getEpicId(epicResult.stdout)

    await runMem(["create", "epic", "--title", "Unlabeled epic"], testDir)

    // Manually add a label to the first epic in the JSONL
    const jsonlPath = join(testDir, ".mem", "issues.jsonl")
    const content = await readFile(jsonlPath, "utf-8")
    const lines = content.split("\n").filter((l) => l.trim() !== "")
    const updated = lines.map((line) => {
      const obj = JSON.parse(line) as Record<string, unknown>
      if (obj.id === epicId) {
        obj.labels = [{ id: "lb-test1", value: "bug" }]
      }
      return JSON.stringify(obj)
    })
    await writeFile(jsonlPath, updated.join("\n") + "\n")

    const result = await runMem(["list", "epics", "--label", "bug"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: EpicListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data.at(0)?.title).toBe("Labeled epic")
  })
})
