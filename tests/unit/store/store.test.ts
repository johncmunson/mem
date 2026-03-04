import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import {
  loadAll,
  findByType,
  findById,
  append,
} from "../../../src/store/store.js"
import { MemError } from "../../../src/errors.js"
import type { Entity, Epic, Issue } from "../../../src/schema/types.js"

async function setupMem(dir: string, content = ""): Promise<void> {
  const memDir = join(dir, ".mem")
  await mkdir(memDir, { recursive: true })
  await writeFile(join(memDir, "issues.jsonl"), content)
}

describe("store", () => {
  let testDir: string

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), "mem-store-"))
  })

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true })
  })

  describe("loadAll", () => {
    it("returns empty array for empty file", async () => {
      await setupMem(testDir, "")
      const result = await loadAll(testDir)
      expect(result).toEqual([])
    })

    it("returns parsed entities", async () => {
      const epic = JSON.stringify({
        type: "epic",
        id: "ep-1234",
        title: "Test",
        created_at: "2025-01-01T00:00:00Z",
      })
      const issue = JSON.stringify({
        type: "issue",
        id: "is-5678",
        title: "Bug",
        status: "backlog",
        priority: 4,
        created_at: "2025-01-01T00:00:00Z",
      })
      await setupMem(testDir, epic + "\n" + issue + "\n")
      const result = await loadAll(testDir)
      expect(result).toHaveLength(2)
    })

    it("throws VALIDATION_ERROR with line number for corrupt entity", async () => {
      const validLine = JSON.stringify({
        type: "epic",
        id: "ep-1234",
        title: "Good",
        created_at: "2025-01-01T00:00:00Z",
      })
      const corruptLine = JSON.stringify({ type: "epic", id: "bad" })
      await setupMem(testDir, validLine + "\n" + corruptLine + "\n")

      try {
        await loadAll(testDir)
        expect.fail("Expected MemError to be thrown")
      } catch (err) {
        expect(err).toBeInstanceOf(MemError)
        expect((err as MemError).code).toBe("VALIDATION_ERROR")
        expect((err as MemError).message).toContain("line 2")
      }
    })

    it("throws NOT_INITIALIZED when .mem/ does not exist", async () => {
      try {
        await loadAll(testDir)
        expect.fail("Expected MemError to be thrown")
      } catch (err) {
        expect(err).toBeInstanceOf(MemError)
        expect((err as MemError).code).toBe("NOT_INITIALIZED")
      }
    })
  })

  describe("findByType", () => {
    it("filters entities by type", () => {
      const entities: Entity[] = [
        {
          type: "epic",
          id: "ep-1234",
          title: "Epic",
          created_at: "2025-01-01T00:00:00Z",
        },
        {
          type: "issue",
          id: "is-5678",
          title: "Issue",
          status: "backlog",
          priority: 4,
          created_at: "2025-01-01T00:00:00Z",
        },
      ]
      const epics = findByType<Epic>(entities, "epic")
      expect(epics).toHaveLength(1)
      expect(epics[0]?.id).toBe("ep-1234")

      const issues = findByType<Issue>(entities, "issue")
      expect(issues).toHaveLength(1)
      expect(issues[0]?.id).toBe("is-5678")
    })
  })

  describe("findById", () => {
    it("returns the matching entity", () => {
      const entities: Entity[] = [
        {
          type: "epic",
          id: "ep-1234",
          title: "Epic",
          created_at: "2025-01-01T00:00:00Z",
        },
      ]
      expect(findById(entities, "ep-1234")?.id).toBe("ep-1234")
    })

    it("returns undefined for no match", () => {
      expect(findById([], "ep-9999")).toBeUndefined()
    })
  })

  describe("append", () => {
    it("adds an entity to issues.jsonl", async () => {
      await setupMem(testDir, "")
      const entity: Entity = {
        type: "epic",
        id: "ep-1234",
        title: "New Epic",
        created_at: "2025-01-01T00:00:00Z",
      }
      await append(testDir, entity)
      const all = await loadAll(testDir)
      expect(all).toHaveLength(1)
      expect(all[0]).toEqual(entity)
    })
  })
})
