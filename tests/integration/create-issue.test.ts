import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm, readFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { execFile } from "node:child_process"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

const CLI_PATH = join(import.meta.dirname, "../../src/index.ts")
const TSX_PATH = join(import.meta.dirname, "../../node_modules/.bin/tsx")

async function runMem(
  args: string[],
  cwd: string,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(
      TSX_PATH,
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

describe("mem create issue", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("creates an issue with a title and default status/priority", async () => {
    const result = await runMem(
      ["create", "issue", "--title", "Fix the login bug"],
      testDir,
    )

    expect(result.exitCode).toBe(0)

    const output = JSON.parse(result.stdout) as { data: { id: string } }
    expect(output.data.id).toMatch(/^is-[a-z0-9]{4,}$/)

    const jsonl = await readFile(join(testDir, ".mem", "issues.jsonl"), "utf-8")
    const lines = jsonl.trim().split("\n")
    expect(lines).toHaveLength(1)

    const issue = JSON.parse(lines[0] ?? "") as Record<string, unknown>
    expect(issue.type).toBe("issue")
    expect(issue.id).toBe(output.data.id)
    expect(issue.title).toBe("Fix the login bug")
    expect(issue.status).toBe("backlog")
    expect(issue.priority).toBe(4)
    expect(issue.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(issue).not.toHaveProperty("updated_at")
    expect(issue).not.toHaveProperty("closed_at")
    expect(issue).not.toHaveProperty("epic_id")
  })

  it("creates an issue with --description", async () => {
    const result = await runMem(
      ["create", "issue", "--title", "Bug fix", "--description", "Details here"],
      testDir,
    )
    expect(result.exitCode).toBe(0)

    const jsonl = await readFile(join(testDir, ".mem", "issues.jsonl"), "utf-8")
    const issue = JSON.parse(jsonl.trim()) as Record<string, unknown>
    expect(issue.description).toBe("Details here")
  })

  it("creates an issue with --priority", async () => {
    const result = await runMem(
      ["create", "issue", "--title", "Critical bug", "--priority", "0"],
      testDir,
    )
    expect(result.exitCode).toBe(0)

    const jsonl = await readFile(join(testDir, ".mem", "issues.jsonl"), "utf-8")
    const issue = JSON.parse(jsonl.trim()) as Record<string, unknown>
    expect(issue.priority).toBe(0)
  })

  it("creates an issue with --status", async () => {
    const result = await runMem(
      ["create", "issue", "--title", "In review", "--status", "review"],
      testDir,
    )
    expect(result.exitCode).toBe(0)

    const jsonl = await readFile(join(testDir, ".mem", "issues.jsonl"), "utf-8")
    const issue = JSON.parse(jsonl.trim()) as Record<string, unknown>
    expect(issue.status).toBe("review")
  })

  it("creates an issue with --epic", async () => {
    // Create an epic first
    const epicResult = await runMem(
      ["create", "epic", "--title", "Auth overhaul"],
      testDir,
    )
    const epicId = (JSON.parse(epicResult.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(
      ["create", "issue", "--title", "Add JWT", "--epic", epicId],
      testDir,
    )
    expect(result.exitCode).toBe(0)

    const jsonl = await readFile(join(testDir, ".mem", "issues.jsonl"), "utf-8")
    const lines = jsonl.trim().split("\n")
    // Second line is the issue (first is the epic)
    const issue = JSON.parse(lines[1] ?? "") as Record<string, unknown>
    expect(issue.epic_id).toBe(epicId)
  })

  it("creates an issue with all flags combined", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "Epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicResult.stdout) as { data: { id: string } })
      .data.id

    const result = await runMem(
      [
        "create",
        "issue",
        "--title",
        "Full issue",
        "--description",
        "All the details",
        "--priority",
        "1",
        "--status",
        "on_deck",
        "--epic",
        epicId,
      ],
      testDir,
    )
    expect(result.exitCode).toBe(0)

    const jsonl = await readFile(join(testDir, ".mem", "issues.jsonl"), "utf-8")
    const lines = jsonl.trim().split("\n")
    const issue = JSON.parse(lines[1] ?? "") as Record<string, unknown>
    expect(issue.title).toBe("Full issue")
    expect(issue.description).toBe("All the details")
    expect(issue.priority).toBe(1)
    expect(issue.status).toBe("on_deck")
    expect(issue.epic_id).toBe(epicId)
  })

  // --- Error cases ---

  it("returns NOT_INITIALIZED when .mem/ does not exist", async () => {
    const freshDir = await mkdtemp(join(tmpdir(), "mem-noinit-"))
    try {
      const result = await runMem(
        ["create", "issue", "--title", "Test"],
        freshDir,
      )
      expect(result.exitCode).not.toBe(0)
      const err = parseStderr(result.stderr)
      expect(err.error).toBe("NOT_INITIALIZED")
    } finally {
      await rm(freshDir, { recursive: true, force: true })
    }
  })

  it("returns INPUT_ERROR when --title is missing", async () => {
    const result = await runMem(["create", "issue"], testDir)
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns VALIDATION_ERROR for empty title", async () => {
    const result = await runMem(
      ["create", "issue", "--title", ""],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR when title exceeds 300 characters", async () => {
    const result = await runMem(
      ["create", "issue", "--title", "x".repeat(301)],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR for invalid priority", async () => {
    const result = await runMem(
      ["create", "issue", "--title", "Test", "--priority", "5"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR for negative priority", async () => {
    const result = await runMem(
      ["create", "issue", "--title", "Test", "--priority", "-1"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR for non-numeric priority", async () => {
    const result = await runMem(
      ["create", "issue", "--title", "Test", "--priority", "abc"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR for unknown status", async () => {
    const result = await runMem(
      ["create", "issue", "--title", "Test", "--status", "nonexistent"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for non-existent epic", async () => {
    const result = await runMem(
      ["create", "issue", "--title", "Test", "--epic", "ep-nonexistent"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns DUPLICATE_TITLE for same title among standalone issues", async () => {
    await runMem(["create", "issue", "--title", "Duplicate me"], testDir)
    const result = await runMem(
      ["create", "issue", "--title", "Duplicate me"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("DUPLICATE_TITLE")
  })

  it("returns DUPLICATE_TITLE for same title within same epic", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "Epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicResult.stdout) as { data: { id: string } })
      .data.id

    await runMem(
      ["create", "issue", "--title", "Dup in epic", "--epic", epicId],
      testDir,
    )
    const result = await runMem(
      ["create", "issue", "--title", "Dup in epic", "--epic", epicId],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("DUPLICATE_TITLE")
  })

  it("allows same title in different epics", async () => {
    const epic1 = await runMem(
      ["create", "epic", "--title", "Epic 1"],
      testDir,
    )
    const epic1Id = (JSON.parse(epic1.stdout) as { data: { id: string } })
      .data.id
    const epic2 = await runMem(
      ["create", "epic", "--title", "Epic 2"],
      testDir,
    )
    const epic2Id = (JSON.parse(epic2.stdout) as { data: { id: string } })
      .data.id

    await runMem(
      ["create", "issue", "--title", "Same title", "--epic", epic1Id],
      testDir,
    )
    const result = await runMem(
      ["create", "issue", "--title", "Same title", "--epic", epic2Id],
      testDir,
    )
    expect(result.exitCode).toBe(0)
  })

  it("allows same title where one is standalone and one is in an epic", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "Epic"],
      testDir,
    )
    const epicId = (JSON.parse(epicResult.stdout) as { data: { id: string } })
      .data.id

    await runMem(["create", "issue", "--title", "Shared title"], testDir)
    const result = await runMem(
      ["create", "issue", "--title", "Shared title", "--epic", epicId],
      testDir,
    )
    expect(result.exitCode).toBe(0)
  })

  it("returns VALIDATION_ERROR for description exceeding 2500 characters", async () => {
    const result = await runMem(
      ["create", "issue", "--title", "Test", "--description", "x".repeat(2501)],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  // --- JSON input ---

  it("creates an issue via --json with defaults applied", async () => {
    const result = await runMem(
      ["create", "issue", "--json", '{"title":"From JSON"}'],
      testDir,
    )
    expect(result.exitCode).toBe(0)

    const output = JSON.parse(result.stdout) as { data: { id: string } }
    expect(output.data.id).toMatch(/^is-[a-z0-9]{4,}$/)

    const jsonl = await readFile(join(testDir, ".mem", "issues.jsonl"), "utf-8")
    const issue = JSON.parse(jsonl.trim()) as Record<string, unknown>
    expect(issue.title).toBe("From JSON")
    expect(issue.status).toBe("backlog")
    expect(issue.priority).toBe(4)
  })

  it("creates an issue via --json with all fields", async () => {
    const epicResult = await runMem(
      ["create", "epic", "--title", "Epic for JSON"],
      testDir,
    )
    const epicId = (JSON.parse(epicResult.stdout) as { data: { id: string } })
      .data.id

    const input = JSON.stringify({
      title: "Full JSON",
      description: "Details",
      priority: 2,
      status: "review",
      epic_id: epicId,
    })

    const result = await runMem(
      ["create", "issue", "--json", input],
      testDir,
    )
    expect(result.exitCode).toBe(0)

    const jsonl = await readFile(join(testDir, ".mem", "issues.jsonl"), "utf-8")
    const lines = jsonl.trim().split("\n")
    const issue = JSON.parse(lines[1] ?? "") as Record<string, unknown>
    expect(issue.title).toBe("Full JSON")
    expect(issue.description).toBe("Details")
    expect(issue.priority).toBe(2)
    expect(issue.status).toBe("review")
    expect(issue.epic_id).toBe(epicId)
  })

  it("returns INPUT_ERROR for malformed --json", async () => {
    const result = await runMem(
      ["create", "issue", "--json", "broken"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR for unknown fields in --json", async () => {
    const result = await runMem(
      ["create", "issue", "--json", '{"title":"X","bogus":true}'],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns VALIDATION_ERROR for --json missing title", async () => {
    const result = await runMem(
      ["create", "issue", "--json", '{"priority":2}'],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns INPUT_ERROR when --json combined with --title", async () => {
    const result = await runMem(
      ["create", "issue", "--json", '{"title":"X"}', "--title", "Y"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })
})
