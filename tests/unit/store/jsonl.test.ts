import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { readLines, appendLine } from "../../../src/store/jsonl.js"

describe("jsonl", () => {
  let testDir: string
  let filePath: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-jsonl-"))
    filePath = join(testDir, "test.jsonl")
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  describe("readLines", () => {
    it("returns empty array for an empty file", async () => {
      await writeFile(filePath, "")
      const result = await readLines(filePath)
      expect(result).toEqual([])
    })

    it("parses each line as a JSON object", async () => {
      await writeFile(
        filePath,
        '{"type":"epic","id":"ep-1234"}\n{"type":"issue","id":"is-5678"}\n',
      )
      const result = await readLines(filePath)
      expect(result).toEqual([
        { type: "epic", id: "ep-1234" },
        { type: "issue", id: "is-5678" },
      ])
    })

    it("skips blank lines (trailing newline)", async () => {
      await writeFile(filePath, '{"id":"1"}\n\n')
      const result = await readLines(filePath)
      expect(result).toHaveLength(1)
    })
  })

  describe("appendLine", () => {
    it("appends a JSON-serialized line to a file", async () => {
      await writeFile(filePath, "")
      await appendLine(filePath, { type: "epic", id: "ep-1234" })
      const content = await readFile(filePath, "utf-8")
      expect(content).toBe('{"type":"epic","id":"ep-1234"}\n')
    })

    it("appends after existing content", async () => {
      await writeFile(filePath, '{"id":"first"}\n')
      await appendLine(filePath, { id: "second" })
      const content = await readFile(filePath, "utf-8")
      expect(content).toBe('{"id":"first"}\n{"id":"second"}\n')
    })
  })
})
