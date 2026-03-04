import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

describe("mem add label", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("adds a label to an issue and returns the label_id", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "label", id, "bug"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: { label_id: string }
    }
    expect(output.data.label_id).toMatch(/^lb-/)

    // Verify via show
    const show = await runMem(["show", "issue", id], testDir)
    const issue = (
      JSON.parse(show.stdout) as {
        data: { labels: { id: string; value: string }[] }
      }
    ).data
    expect(issue.labels).toHaveLength(1)
    expect(issue.labels[0]?.value).toBe("bug")
  })

  it("adds a label to an epic", async () => {
    const create = await runMem(
      ["create", "epic", "--title", "Test epic"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "label", id, "backend"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      data: { label_id: string }
    }
    expect(output.data.label_id).toMatch(/^lb-/)

    // Verify via show
    const show = await runMem(["show", "epic", id], testDir)
    const epic = (
      JSON.parse(show.stdout) as {
        data: { labels: { id: string; value: string }[] }
      }
    ).data
    expect(epic.labels).toHaveLength(1)
    expect(epic.labels[0]?.value).toBe("backend")
  })

  it("keeps labels sorted alphabetically", async () => {
    const create = await runMem(
      ["create", "issue", "--title", "Test issue"],
      testDir,
    )
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    await runMem(["add", "label", id, "security"], testDir)
    await runMem(["add", "label", id, "bug"], testDir)
    await runMem(["add", "label", id, "frontend"], testDir)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (
      JSON.parse(show.stdout) as {
        data: { labels: { id: string; value: string }[] }
      }
    ).data
    expect(issue.labels).toHaveLength(3)
    expect(issue.labels.map((l) => l.value)).toEqual([
      "bug",
      "frontend",
      "security",
    ])
  })

  it("returns INPUT_ERROR when no arguments are provided", async () => {
    const result = await runMem(["add", "label"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns INPUT_ERROR when only one argument is provided", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "label", id], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns REFERENCE_NOT_FOUND for nonexistent entity ID", async () => {
    const result = await runMem(["add", "label", "is-nonexist", "bug"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("REFERENCE_NOT_FOUND")
  })

  it("returns VALIDATION_ERROR for uppercase label", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "label", id, "Bug"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR for label with spaces", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "label", id, "my bug"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns VALIDATION_ERROR for label exceeding 50 characters", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const longLabel = "a".repeat(51)
    const result = await runMem(["add", "label", id, longLabel], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("VALIDATION_ERROR")
  })

  it("returns LABEL_NOT_ALLOWED when config.labels is set and label is not in list", async () => {
    // Override config with a labels list
    const configPath = join(testDir, ".mem", "config.json")
    const config = JSON.parse(await readFile(configPath, "utf-8")) as Record<
      string,
      unknown
    >
    config.labels = ["bug", "feature"]
    await writeFile(configPath, JSON.stringify(config))

    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "label", id, "security"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("LABEL_NOT_ALLOWED")
  })

  it("succeeds when config.labels is set and label is in list", async () => {
    const configPath = join(testDir, ".mem", "config.json")
    const config = JSON.parse(await readFile(configPath, "utf-8")) as Record<
      string,
      unknown
    >
    config.labels = ["bug", "feature"]
    await writeFile(configPath, JSON.stringify(config))

    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const result = await runMem(["add", "label", id, "bug"], testDir)

    expect(result.exitCode).toBe(0)
  })

  it("returns DUPLICATE_LABEL when label already exists on entity", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    await runMem(["add", "label", id, "bug"], testDir)
    const result = await runMem(["add", "label", id, "bug"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("DUPLICATE_LABEL")
  })

  it("returns LIMIT_EXCEEDED when entity already has 10 labels", async () => {
    // Remove labels config to allow unrestricted labels
    const configPath = join(testDir, ".mem", "config.json")
    const config = JSON.parse(await readFile(configPath, "utf-8")) as Record<
      string,
      unknown
    >
    delete config.labels
    await writeFile(configPath, JSON.stringify(config))

    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    for (let i = 0; i < 10; i++) {
      await runMem(["add", "label", id, `label${String(i)}`], testDir)
    }

    const result = await runMem(["add", "label", id, "onemore"], testDir)

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("LIMIT_EXCEEDED")
  })

  it("sets updated_at on the entity after adding a label", async () => {
    const create = await runMem(["create", "issue", "--title", "Test"], testDir)
    const id = (JSON.parse(create.stdout) as { data: { id: string } }).data.id

    const before = new Date().toISOString()
    await runMem(["add", "label", id, "bug"], testDir)

    const show = await runMem(["show", "issue", id], testDir)
    const issue = (JSON.parse(show.stdout) as { data: { updated_at: string } })
      .data
    expect(issue.updated_at).toBeDefined()
    expect(new Date(issue.updated_at).getTime()).toBeGreaterThanOrEqual(
      new Date(before).getTime() - 1000,
    )
  })
})
