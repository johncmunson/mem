import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { loadConfig } from "../../../src/core/config.js"
import { MemError } from "../../../src/errors.js"

const VALID_CONFIG = {
  default_status: "backlog",
  statuses: [
    { name: "backlog" },
    { name: "in_progress" },
    { name: "closed", terminal: true },
  ],
}

async function writeConfig(dir: string, config: unknown): Promise<void> {
  const memDir = join(dir, ".mem")
  await mkdir(memDir, { recursive: true })
  await writeFile(join(memDir, "config.json"), JSON.stringify(config))
}

async function expectMemError(
  promise: Promise<unknown>,
  code: string,
): Promise<void> {
  try {
    await promise
    expect.fail("Expected MemError to be thrown")
  } catch (err) {
    expect(err).toBeInstanceOf(MemError)
    expect((err as MemError).code).toBe(code)
  }
}

describe("loadConfig", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-config-"))
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("returns a valid Config object", async () => {
    await writeConfig(testDir, VALID_CONFIG)
    const config = await loadConfig(testDir)
    expect(config.default_status).toBe("backlog")
    expect(config.statuses).toHaveLength(3)
  })

  it("throws NOT_INITIALIZED when .mem/ does not exist", async () => {
    await expectMemError(loadConfig(testDir), "NOT_INITIALIZED")
  })

  it("throws NOT_INITIALIZED when config.json does not exist", async () => {
    await mkdir(join(testDir, ".mem"))
    await expectMemError(loadConfig(testDir), "NOT_INITIALIZED")
  })

  it("throws VALIDATION_ERROR when config contains invalid JSON", async () => {
    const memDir = join(testDir, ".mem")
    await mkdir(memDir, { recursive: true })
    await writeFile(join(memDir, "config.json"), "not valid json {{{")
    await expectMemError(loadConfig(testDir), "VALIDATION_ERROR")
  })

  it("throws VALIDATION_ERROR when fewer than 2 statuses", async () => {
    await writeConfig(testDir, {
      default_status: "todo",
      statuses: [{ name: "todo" }],
    })
    await expectMemError(loadConfig(testDir), "VALIDATION_ERROR")
  })

  it("throws VALIDATION_ERROR when status names are not unique", async () => {
    await writeConfig(testDir, {
      default_status: "todo",
      statuses: [{ name: "todo" }, { name: "todo" }],
    })
    await expectMemError(loadConfig(testDir), "VALIDATION_ERROR")
  })

  it("throws VALIDATION_ERROR when default_status is not a valid status name", async () => {
    await writeConfig(testDir, {
      default_status: "nonexistent",
      statuses: [{ name: "backlog" }, { name: "closed", terminal: true }],
    })
    await expectMemError(loadConfig(testDir), "VALIDATION_ERROR")
  })

  it("throws VALIDATION_ERROR when default_status is terminal", async () => {
    await writeConfig(testDir, {
      default_status: "closed",
      statuses: [{ name: "backlog" }, { name: "closed", terminal: true }],
    })
    await expectMemError(loadConfig(testDir), "VALIDATION_ERROR")
  })

  it("throws VALIDATION_ERROR when enforce_blockers has unrecognized status", async () => {
    await writeConfig(testDir, {
      ...VALID_CONFIG,
      enforce_blockers: ["nonexistent"],
    })
    await expectMemError(loadConfig(testDir), "VALIDATION_ERROR")
  })

  it("throws VALIDATION_ERROR when labels contain uppercase", async () => {
    await writeConfig(testDir, {
      ...VALID_CONFIG,
      labels: ["Bug"],
    })
    await expectMemError(loadConfig(testDir), "VALIDATION_ERROR")
  })

  it("throws VALIDATION_ERROR when labels contain spaces", async () => {
    await writeConfig(testDir, {
      ...VALID_CONFIG,
      labels: ["my label"],
    })
    await expectMemError(loadConfig(testDir), "VALIDATION_ERROR")
  })

  it("throws VALIDATION_ERROR when label exceeds 50 chars", async () => {
    await writeConfig(testDir, {
      ...VALID_CONFIG,
      labels: ["a".repeat(51)],
    })
    await expectMemError(loadConfig(testDir), "VALIDATION_ERROR")
  })

  it("throws VALIDATION_ERROR when labels have duplicates", async () => {
    await writeConfig(testDir, {
      ...VALID_CONFIG,
      labels: ["bug", "bug"],
    })
    await expectMemError(loadConfig(testDir), "VALIDATION_ERROR")
  })

  it("accepts valid enforce_blockers", async () => {
    await writeConfig(testDir, {
      ...VALID_CONFIG,
      enforce_blockers: ["in_progress", "closed"],
    })
    const config = await loadConfig(testDir)
    expect(config.enforce_blockers).toEqual(["in_progress", "closed"])
  })

  it("accepts valid labels", async () => {
    await writeConfig(testDir, {
      ...VALID_CONFIG,
      labels: ["bug", "feature"],
    })
    const config = await loadConfig(testDir)
    expect(config.labels).toEqual(["bug", "feature"])
  })
})
