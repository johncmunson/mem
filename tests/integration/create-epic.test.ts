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
  // stderr may contain npm warnings before the JSON — find the JSON line
  const lines = stderr.split("\n")
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim() ?? ""
    if (line.startsWith("{")) {
      return JSON.parse(line) as { error: string; message: string }
    }
  }
  throw new Error(`No JSON found in stderr: ${stderr}`)
}

describe("mem create epic", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("creates an epic with a title and returns its ID", async () => {
    const result = await runMem(
      ["create", "epic", "--title", "Auth overhaul"],
      testDir,
    )

    expect(result.exitCode).toBe(0)

    const output = JSON.parse(result.stdout) as { data: { id: string } }
    expect(output.data.id).toMatch(/^ep-[a-z0-9]{4,}$/)

    // Verify persisted to JSONL
    const jsonl = await readFile(join(testDir, ".mem", "issues.jsonl"), "utf-8")
    const lines = jsonl.trim().split("\n")
    expect(lines).toHaveLength(1)

    const epic = JSON.parse(lines[0] ?? "") as Record<string, unknown>
    expect(epic.type).toBe("epic")
    expect(epic.id).toBe(output.data.id)
    expect(epic.title).toBe("Auth overhaul")
    expect(epic.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(epic).not.toHaveProperty("updated_at")
  })

  it("returns NOT_INITIALIZED when .mem/ does not exist", async () => {
    const freshDir = await mkdtemp(join(tmpdir(), "mem-noinit-"))
    try {
      const result = await runMem(
        ["create", "epic", "--title", "Test"],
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
    const result = await runMem(["create", "epic"], testDir)
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns VALIDATION_ERROR for empty title", async () => {
    const result = await runMem(
      ["create", "epic", "--title", ""],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR when title exceeds 300 characters", async () => {
    const result = await runMem(
      ["create", "epic", "--title", "x".repeat(301)],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns DUPLICATE_TITLE when creating an epic with the same title", async () => {
    await runMem(["create", "epic", "--title", "Auth overhaul"], testDir)
    const result = await runMem(
      ["create", "epic", "--title", "Auth overhaul"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("DUPLICATE_TITLE")
  })

  it("creates an epic with --description", async () => {
    const result = await runMem(
      ["create", "epic", "--title", "Epic with desc", "--description", "Some details"],
      testDir,
    )
    expect(result.exitCode).toBe(0)

    const jsonl = await readFile(join(testDir, ".mem", "issues.jsonl"), "utf-8")
    const epic = JSON.parse(jsonl.trim()) as Record<string, unknown>
    expect(epic.description).toBe("Some details")
  })

  it("creates an epic via --json", async () => {
    const result = await runMem(
      ["create", "epic", "--json", '{"title":"From JSON"}'],
      testDir,
    )
    expect(result.exitCode).toBe(0)

    const output = JSON.parse(result.stdout) as { data: { id: string } }
    expect(output.data.id).toMatch(/^ep-[a-z0-9]{4,}$/)

    const jsonl = await readFile(join(testDir, ".mem", "issues.jsonl"), "utf-8")
    const epic = JSON.parse(jsonl.trim()) as Record<string, unknown>
    expect(epic.title).toBe("From JSON")
  })

  it("creates an epic via --json with description", async () => {
    const result = await runMem(
      [
        "create",
        "epic",
        "--json",
        '{"title":"With Desc","description":"A description"}',
      ],
      testDir,
    )
    expect(result.exitCode).toBe(0)

    const jsonl = await readFile(join(testDir, ".mem", "issues.jsonl"), "utf-8")
    const epic = JSON.parse(jsonl.trim()) as Record<string, unknown>
    expect(epic.title).toBe("With Desc")
    expect(epic.description).toBe("A description")
  })

  it("returns INPUT_ERROR for malformed --json", async () => {
    const result = await runMem(
      ["create", "epic", "--json", "not valid json"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR for unknown fields in --json", async () => {
    const result = await runMem(
      ["create", "epic", "--json", '{"title":"X","unknown_field":"Y"}'],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when --json and --title are combined", async () => {
    const result = await runMem(
      ["create", "epic", "--json", '{"title":"X"}', "--title", "Y"],
      testDir,
    )
    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })
})
