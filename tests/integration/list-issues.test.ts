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

interface ListItem {
  id: string
  title: string
  description: string | null
  epic_id: string | null
  status: string
  priority: number
  counts: { labels: number; notes: number; acceptance_criteria: number }
}

describe("mem list issues", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("returns empty array when no issues exist", async () => {
    const result = await runMem(["list", "issues"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toEqual([])
  })

  it("returns all issues with correct shape", async () => {
    await runMem(
      ["create", "issue", "--title", "First issue", "--priority", "2"],
      testDir,
    )
    await runMem(
      ["create", "issue", "--title", "Second issue", "--description", "Some details"],
      testDir,
    )

    const result = await runMem(["list", "issues"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(2)

    // Default sort is created_at descending, so second issue first
    const item = output.data.at(0)
    expect(item?.id).toMatch(/^is-/)
    expect(item?.title).toBe("Second issue")
    expect(item?.description).toBe("Some details")
    expect(item?.epic_id).toBeNull()
    expect(item?.status).toBe("backlog")
    expect(item?.priority).toBe(4)
    expect(item?.counts).toEqual({
      labels: 0,
      notes: 0,
      acceptance_criteria: 0,
    })

    const first = output.data.at(1)
    expect(first?.title).toBe("First issue")
    expect(first?.description).toBeNull()
    expect(first?.priority).toBe(2)
  })

  it("filters by --status", async () => {
    await runMem(
      ["create", "issue", "--title", "Backlog item"],
      testDir,
    )
    await runMem(
      ["create", "issue", "--title", "In progress item", "--status", "in_progress"],
      testDir,
    )

    const result = await runMem(
      ["list", "issues", "--status", "in_progress"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data.at(0)?.title).toBe("In progress item")
  })

  it("filters by --priority", async () => {
    await runMem(
      ["create", "issue", "--title", "Low priority", "--priority", "4"],
      testDir,
    )
    await runMem(
      ["create", "issue", "--title", "Critical", "--priority", "0"],
      testDir,
    )

    const result = await runMem(
      ["list", "issues", "--priority", "0"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data.at(0)?.title).toBe("Critical")
  })

  it("filters by --epic", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "My epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicResult.stdout) as { data: { id: string } }).data.id

    await runMem(
      ["create", "issue", "--title", "In epic", "--epic", epicId],
      testDir,
    )
    await runMem(
      ["create", "issue", "--title", "Standalone"],
      testDir,
    )

    const result = await runMem(
      ["list", "issues", "--epic", epicId],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data.at(0)?.title).toBe("In epic")
    expect(output.data.at(0)?.epic_id).toBe(epicId)
  })

  it("filters by --no-epic", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "My epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicResult.stdout) as { data: { id: string } }).data.id

    await runMem(
      ["create", "issue", "--title", "In epic", "--epic", epicId],
      testDir,
    )
    await runMem(
      ["create", "issue", "--title", "Standalone"],
      testDir,
    )

    const result = await runMem(
      ["list", "issues", "--no-epic"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data.at(0)?.title).toBe("Standalone")
  })

  it("filters with repeatable --status (OR within filter)", async () => {
    await runMem(["create", "issue", "--title", "A", "--status", "backlog"], testDir)
    await runMem(["create", "issue", "--title", "B", "--status", "in_progress"], testDir)
    await runMem(["create", "issue", "--title", "C", "--status", "review"], testDir)

    const result = await runMem(
      ["list", "issues", "--status", "backlog", "--status", "review"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(2)
    const titles = output.data.map((i) => i.title).sort()
    expect(titles).toEqual(["A", "C"])
  })

  it("filters with repeatable --priority (OR within filter)", async () => {
    await runMem(["create", "issue", "--title", "P0", "--priority", "0"], testDir)
    await runMem(["create", "issue", "--title", "P2", "--priority", "2"], testDir)
    await runMem(["create", "issue", "--title", "P4", "--priority", "4"], testDir)

    const result = await runMem(
      ["list", "issues", "--priority", "0", "--priority", "2"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(2)
    const titles = output.data.map((i) => i.title).sort()
    expect(titles).toEqual(["P0", "P2"])
  })

  it("ANDs different filter types together", async () => {
    await runMem(
      ["create", "issue", "--title", "Match", "--status", "in_progress", "--priority", "1"],
      testDir,
    )
    await runMem(
      ["create", "issue", "--title", "Wrong status", "--status", "backlog", "--priority", "1"],
      testDir,
    )
    await runMem(
      ["create", "issue", "--title", "Wrong priority", "--status", "in_progress", "--priority", "4"],
      testDir,
    )

    const result = await runMem(
      ["list", "issues", "--status", "in_progress", "--priority", "1"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(1)
    expect(output.data.at(0)?.title).toBe("Match")
  })

  // --- Sorting ---

  it("sorts by priority ascending by default (critical first)", async () => {
    await runMem(["create", "issue", "--title", "Low", "--priority", "4"], testDir)
    await runMem(["create", "issue", "--title", "Critical", "--priority", "0"], testDir)
    await runMem(["create", "issue", "--title", "Medium", "--priority", "2"], testDir)

    const result = await runMem(
      ["list", "issues", "--sort", "priority"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data.map((i) => i.title)).toEqual(["Critical", "Medium", "Low"])
  })

  it("sorts by priority descending when --desc specified", async () => {
    await runMem(["create", "issue", "--title", "Low", "--priority", "4"], testDir)
    await runMem(["create", "issue", "--title", "Critical", "--priority", "0"], testDir)

    const result = await runMem(
      ["list", "issues", "--sort", "priority", "--desc"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data.at(0)?.title).toBe("Low")
    expect(output.data.at(1)?.title).toBe("Critical")
  })

  it("sorts by title ascending with --asc", async () => {
    await runMem(["create", "issue", "--title", "Banana"], testDir)
    await runMem(["create", "issue", "--title", "Apple"], testDir)
    await runMem(["create", "issue", "--title", "Cherry"], testDir)

    const result = await runMem(
      ["list", "issues", "--sort", "title", "--asc"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data.map((i) => i.title)).toEqual(["Apple", "Banana", "Cherry"])
  })

  it("default sort is created_at descending (newest first)", async () => {
    await runMem(["create", "issue", "--title", "First"], testDir)
    await runMem(["create", "issue", "--title", "Second"], testDir)
    await runMem(["create", "issue", "--title", "Third"], testDir)

    const result = await runMem(["list", "issues"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data.map((i) => i.title)).toEqual(["Third", "Second", "First"])
  })

  it("sorts by status using config order", async () => {
    await runMem(["create", "issue", "--title", "Review", "--status", "review"], testDir)
    await runMem(["create", "issue", "--title", "Backlog", "--status", "backlog"], testDir)
    await runMem(["create", "issue", "--title", "InProg", "--status", "in_progress"], testDir)

    const result = await runMem(
      ["list", "issues", "--sort", "status", "--asc"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    // Config order: backlog, on_deck, in_progress, review, closed, wont_fix
    expect(output.data.map((i) => i.title)).toEqual(["Backlog", "InProg", "Review"])
  })

  // --- Limit ---

  it("limits results with --limit", async () => {
    await runMem(["create", "issue", "--title", "A"], testDir)
    await runMem(["create", "issue", "--title", "B"], testDir)
    await runMem(["create", "issue", "--title", "C"], testDir)

    const result = await runMem(
      ["list", "issues", "--limit", "2"],
      testDir,
    )

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: ListItem[] }
    expect(output.data).toHaveLength(2)
  })

  // --- Error cases ---

  it("returns VALIDATION_ERROR for invalid --status", async () => {
    const result = await runMem(
      ["list", "issues", "--status", "nonexistent"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR for invalid --priority", async () => {
    const result = await runMem(
      ["list", "issues", "--priority", "9"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR for invalid --sort field", async () => {
    const result = await runMem(
      ["list", "issues", "--sort", "bogus"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns INPUT_ERROR when --epic and --no-epic are combined", async () => {
    const result = await runMem(
      ["list", "issues", "--epic", "ep-1234", "--no-epic"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when --asc and --desc are combined", async () => {
    const result = await runMem(
      ["list", "issues", "--asc", "--desc"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns VALIDATION_ERROR for non-positive --limit", async () => {
    const result = await runMem(
      ["list", "issues", "--limit", "0"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns LABEL_NOT_ALLOWED for unconfigured label when labels are configured", async () => {
    const result = await runMem(
      ["list", "issues", "--label", "nonexistent"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("LABEL_NOT_ALLOWED")
  })

  it("returns NOT_INITIALIZED when .mem/ does not exist", async () => {
    const freshDir = await mkdtemp(join(tmpdir(), "mem-noinit-"))
    try {
      const result = await runMem(["list", "issues"], freshDir)
      expect(result.exitCode).not.toBe(0)
      const err = parseStderr(result.stderr)
      expect(err.error).toBe("NOT_INITIALIZED")
    } finally {
      await rm(freshDir, { recursive: true, force: true })
    }
  })
})
