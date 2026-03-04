import { describe, it, expect, beforeEach, afterEach } from "vitest"
import {
  mkdtemp,
  rm,
  readdir,
  readFile,
  writeFile,
  mkdir,
} from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { execFile } from "node:child_process"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

const CLI_PATH = join(import.meta.dirname, "../../src/index.ts")
const TSX_PATH = join(import.meta.dirname, "../../node_modules/.bin/tsx")

interface StatusEntry {
  name: string
  terminal?: boolean
}

interface Config {
  default_status: string
  statuses: StatusEntry[]
  enforce_blockers?: string[]
  labels?: string[]
}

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

function parseConfig(raw: string): Config {
  return JSON.parse(raw) as Config
}

describe("mem init", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("creates .mem directory with config.json and issues.jsonl", async () => {
    const result = await runMem(["init"], testDir)

    expect(result.exitCode).toBe(0)

    const memDir = join(testDir, ".mem")
    const entries = await readdir(memDir)
    expect(entries.sort()).toEqual(["config.json", "issues.jsonl"])
  })

  it("creates config.json with valid default configuration", async () => {
    await runMem(["init"], testDir)

    const configPath = join(testDir, ".mem", "config.json")
    const raw = await readFile(configPath, "utf-8")
    const config = parseConfig(raw)

    expect(config.default_status).toBe("backlog")
    expect(config.statuses).toBeInstanceOf(Array)
    expect(config.statuses.length).toBeGreaterThanOrEqual(2)

    const statusNames = config.statuses.map((s) => s.name)
    expect(statusNames).toContain(config.default_status)

    const terminalStatuses = config.statuses.filter((s) => s.terminal)
    expect(terminalStatuses.length).toBeGreaterThan(0)

    // default_status must not be terminal
    const defaultEntry = config.statuses.find(
      (s) => s.name === config.default_status,
    )
    expect(defaultEntry?.terminal).toBeFalsy()
  })

  it("creates an empty issues.jsonl", async () => {
    await runMem(["init"], testDir)

    const issuesPath = join(testDir, ".mem", "issues.jsonl")
    const content = await readFile(issuesPath, "utf-8")
    expect(content).toBe("")
  })

  it("creates missing config.json when .mem/ exists with only issues.jsonl", async () => {
    const memDir = join(testDir, ".mem")
    await mkdir(memDir)
    const issuesPath = join(memDir, "issues.jsonl")
    await writeFile(issuesPath, '{"type":"issue"}\n')

    const result = await runMem(["init"], testDir)
    expect(result.exitCode).toBe(0)

    // config.json should be created
    const config = parseConfig(
      await readFile(join(memDir, "config.json"), "utf-8"),
    )
    expect(config.default_status).toBe("backlog")

    // issues.jsonl should be untouched
    const issuesContent = await readFile(issuesPath, "utf-8")
    expect(issuesContent).toBe('{"type":"issue"}\n')
  })

  it("creates missing issues.jsonl when .mem/ exists with only config.json", async () => {
    const memDir = join(testDir, ".mem")
    await mkdir(memDir)
    const configPath = join(memDir, "config.json")
    const customConfig = JSON.stringify({ custom: true })
    await writeFile(configPath, customConfig)

    const result = await runMem(["init"], testDir)
    expect(result.exitCode).toBe(0)

    // issues.jsonl should be created
    const issuesContent = await readFile(
      join(memDir, "issues.jsonl"),
      "utf-8",
    )
    expect(issuesContent).toBe("")

    // config.json should be untouched
    const configContent = await readFile(configPath, "utf-8")
    expect(configContent).toBe(customConfig)
  })

  it("does not overwrite existing files when run again", async () => {
    // First init
    await runMem(["init"], testDir)

    // Modify config.json to detect if it gets overwritten
    const configPath = join(testDir, ".mem", "config.json")
    const customConfig = JSON.stringify({ custom: true })
    await writeFile(configPath, customConfig)

    // Add content to issues.jsonl
    const issuesPath = join(testDir, ".mem", "issues.jsonl")
    const issueData = '{"type":"issue","id":"is-test"}\n'
    await writeFile(issuesPath, issueData)

    // Second init
    const result = await runMem(["init"], testDir)
    expect(result.exitCode).toBe(0)

    // Verify files were NOT overwritten
    const configContent = await readFile(configPath, "utf-8")
    expect(configContent).toBe(customConfig)

    const issuesContent = await readFile(issuesPath, "utf-8")
    expect(issuesContent).toBe(issueData)
  })

  it("outputs { success: true } on stdout", async () => {
    const result = await runMem(["init"], testDir)

    const output: unknown = JSON.parse(result.stdout)
    expect(output).toEqual({ success: true })
  })

  it("outputs { success: true } even when already initialized", async () => {
    await runMem(["init"], testDir)
    const result = await runMem(["init"], testDir)

    const output: unknown = JSON.parse(result.stdout)
    expect(output).toEqual({ success: true })
    expect(result.exitCode).toBe(0)
  })
})
