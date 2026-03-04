import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm, appendFile, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runMem, parseStderr } from "./helpers.js"

interface LabelListItem {
  label: string
  count: number
}

/** Append a raw entity to issues.jsonl for test setup */
async function appendEntity(
  testDir: string,
  entity: Record<string, unknown>,
): Promise<void> {
  await appendFile(
    join(testDir, ".mem", "issues.jsonl"),
    JSON.stringify(entity) + "\n",
  )
}

describe("mem list labels", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-test-"))
    await runMem(["init"], testDir)
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  it("returns all configured labels with count 0 when no entities exist", async () => {
    const result = await runMem(["list", "labels"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: LabelListItem[] }
    expect(output.data).toEqual([
      { label: "backend", count: 0 },
      { label: "bug", count: 0 },
      { label: "feature", count: 0 },
      { label: "frontend", count: 0 },
      { label: "security", count: 0 },
    ])
  })

  it("when labels not configured, only shows labels in use", async () => {
    // Remove labels from config to make it unconfigured
    const configPath = join(testDir, ".mem", "config.json")
    const config = JSON.parse(await readFile(configPath, "utf-8")) as Record<
      string,
      unknown
    >
    delete config.labels
    await writeFile(configPath, JSON.stringify(config, null, 2) + "\n")

    await appendEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Issue A",
      status: "backlog",
      priority: 4,
      labels: [{ id: "lb-01", value: "custom-label" }],
      created_at: "2026-01-01T00:00:00Z",
    })
    await appendEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Issue B",
      status: "backlog",
      priority: 4,
      created_at: "2026-01-02T00:00:00Z",
    })

    const result = await runMem(["list", "labels"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: LabelListItem[] }
    expect(output.data).toEqual([{ label: "custom-label", count: 1 }])
  })

  it("when labels not configured and no labels in use, returns empty array", async () => {
    const configPath = join(testDir, ".mem", "config.json")
    const config = JSON.parse(await readFile(configPath, "utf-8")) as Record<
      string,
      unknown
    >
    delete config.labels
    await writeFile(configPath, JSON.stringify(config, null, 2) + "\n")

    await runMem(["create", "issue", "--title", "No labels"], testDir)

    const result = await runMem(["list", "labels"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: LabelListItem[] }
    expect(output.data).toEqual([])
  })

  it("--open filters to labels on non-terminal issues and open epics", async () => {
    // Issue in non-terminal status with "bug" label
    await appendEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Open issue",
      status: "backlog",
      priority: 4,
      labels: [{ id: "lb-01", value: "bug" }],
      created_at: "2026-01-01T00:00:00Z",
    })
    // Issue in terminal status with "security" label — should NOT be counted
    await appendEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Closed issue",
      status: "closed",
      priority: 4,
      labels: [{ id: "lb-02", value: "security" }],
      created_at: "2026-01-02T00:00:00Z",
      closed_at: "2026-01-02T00:00:00Z",
    })
    // Epic with open children — should be counted
    await appendEntity(testDir, {
      type: "epic",
      id: "ep-0001",
      title: "Open epic",
      labels: [{ id: "lb-03", value: "feature" }],
      created_at: "2026-01-03T00:00:00Z",
    })
    // Child issue for the epic (non-terminal)
    await appendEntity(testDir, {
      type: "issue",
      id: "is-0003",
      title: "Epic child",
      status: "in_progress",
      priority: 4,
      epic_id: "ep-0001",
      created_at: "2026-01-04T00:00:00Z",
    })

    const result = await runMem(["list", "labels", "--open"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: LabelListItem[] }
    // bug: 1 (open issue), feature: 1 (open epic), security: 0 (closed issue excluded)
    expect(output.data).toEqual([
      { label: "backend", count: 0 },
      { label: "bug", count: 1 },
      { label: "feature", count: 1 },
      { label: "frontend", count: 0 },
      { label: "security", count: 0 },
    ])
  })

  it("--closed filters to labels on terminal issues and closed epics", async () => {
    // Issue in terminal status with "security" label
    await appendEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Closed issue",
      status: "closed",
      priority: 4,
      labels: [{ id: "lb-01", value: "security" }],
      created_at: "2026-01-01T00:00:00Z",
      closed_at: "2026-01-01T00:00:00Z",
    })
    // Issue in non-terminal status — should NOT be counted
    await appendEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Open issue",
      status: "backlog",
      priority: 4,
      labels: [{ id: "lb-02", value: "bug" }],
      created_at: "2026-01-02T00:00:00Z",
    })
    // Epic with all terminal children — should be counted
    await appendEntity(testDir, {
      type: "epic",
      id: "ep-0001",
      title: "Done epic",
      labels: [{ id: "lb-03", value: "feature" }],
      created_at: "2026-01-03T00:00:00Z",
    })
    await appendEntity(testDir, {
      type: "issue",
      id: "is-0003",
      title: "Epic child closed",
      status: "closed",
      priority: 4,
      epic_id: "ep-0001",
      created_at: "2026-01-04T00:00:00Z",
      closed_at: "2026-01-04T00:00:00Z",
    })
    // Epic with open children — should NOT be counted
    await appendEntity(testDir, {
      type: "epic",
      id: "ep-0002",
      title: "Open epic",
      labels: [{ id: "lb-04", value: "backend" }],
      created_at: "2026-01-05T00:00:00Z",
    })
    await appendEntity(testDir, {
      type: "issue",
      id: "is-0004",
      title: "Epic child open",
      status: "in_progress",
      priority: 4,
      epic_id: "ep-0002",
      created_at: "2026-01-06T00:00:00Z",
    })

    const result = await runMem(["list", "labels", "--closed"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: LabelListItem[] }
    expect(output.data).toEqual([
      { label: "backend", count: 0 },
      { label: "bug", count: 0 },
      { label: "feature", count: 1 },
      { label: "frontend", count: 0 },
      { label: "security", count: 1 },
    ])
  })

  it("returns INPUT_ERROR when --open and --closed are combined", async () => {
    const result = await runMem(
      ["list", "labels", "--open", "--closed"],
      testDir,
    )

    expect(result.exitCode).not.toBe(0)
    const err = parseStderr(result.stderr)
    expect(err.error).toBe("INPUT_ERROR")
  })

  it("returns NOT_INITIALIZED when .mem/ does not exist", async () => {
    const freshDir = await mkdtemp(join(tmpdir(), "mem-noinit-"))
    try {
      const result = await runMem(["list", "labels"], freshDir)
      expect(result.exitCode).not.toBe(0)
      const err = parseStderr(result.stderr)
      expect(err.error).toBe("NOT_INITIALIZED")
    } finally {
      await rm(freshDir, { recursive: true, force: true })
    }
  })

  it("returns empty array when configured labels list is empty", async () => {
    const configPath = join(testDir, ".mem", "config.json")
    const config = JSON.parse(await readFile(configPath, "utf-8")) as Record<
      string,
      unknown
    >
    config.labels = []
    await writeFile(configPath, JSON.stringify(config, null, 2) + "\n")

    const result = await runMem(["list", "labels"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: LabelListItem[] }
    expect(output.data).toEqual([])
  })

  it("excludes data labels not in configured list", async () => {
    // Entity has a label that is NOT in the configured list (stale label)
    await appendEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Issue with stale label",
      status: "backlog",
      priority: 4,
      labels: [
        { id: "lb-01", value: "bug" },
        { id: "lb-02", value: "stale-label" },
      ],
      created_at: "2026-01-01T00:00:00Z",
    })

    const result = await runMem(["list", "labels"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: LabelListItem[] }
    // stale-label should not appear; bug should have count 1
    expect(output.data.find((l) => l.label === "stale-label")).toBeUndefined()
    expect(output.data.find((l) => l.label === "bug")?.count).toBe(1)
  })

  it("--open includes empty epics with labels", async () => {
    // Empty epic (no children) should be considered "open"
    await appendEntity(testDir, {
      type: "epic",
      id: "ep-0001",
      title: "Empty epic",
      labels: [{ id: "lb-01", value: "feature" }],
      created_at: "2026-01-01T00:00:00Z",
    })

    const result = await runMem(["list", "labels", "--open"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: LabelListItem[] }
    expect(output.data.find((l) => l.label === "feature")?.count).toBe(1)
  })

  it("--closed excludes empty epics", async () => {
    // Empty epic should NOT be considered "closed"
    await appendEntity(testDir, {
      type: "epic",
      id: "ep-0001",
      title: "Empty epic",
      labels: [{ id: "lb-01", value: "feature" }],
      created_at: "2026-01-01T00:00:00Z",
    })

    const result = await runMem(["list", "labels", "--closed"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: LabelListItem[] }
    expect(output.data.find((l) => l.label === "feature")?.count).toBe(0)
  })

  it("counts labels across issues and epics", async () => {
    await appendEntity(testDir, {
      type: "issue",
      id: "is-0001",
      title: "Issue A",
      status: "backlog",
      priority: 4,
      labels: [
        { id: "lb-01", value: "bug" },
        { id: "lb-02", value: "backend" },
      ],
      created_at: "2026-01-01T00:00:00Z",
    })
    await appendEntity(testDir, {
      type: "issue",
      id: "is-0002",
      title: "Issue B",
      status: "backlog",
      priority: 4,
      labels: [{ id: "lb-03", value: "bug" }],
      created_at: "2026-01-02T00:00:00Z",
    })
    await appendEntity(testDir, {
      type: "epic",
      id: "ep-0001",
      title: "Epic A",
      labels: [{ id: "lb-04", value: "feature" }],
      created_at: "2026-01-03T00:00:00Z",
    })

    const result = await runMem(["list", "labels"], testDir)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as { data: LabelListItem[] }
    expect(output.data).toEqual([
      { label: "backend", count: 1 },
      { label: "bug", count: 2 },
      { label: "feature", count: 1 },
      { label: "frontend", count: 0 },
      { label: "security", count: 0 },
    ])
  })
})
