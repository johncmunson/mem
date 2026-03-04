import { describe, it, expect, vi } from "vitest"

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>()
  return {
    ...actual,
    // Always returns zeros → randomBase36 always produces "0000..."
    randomBytes: vi.fn((size: number): Buffer => Buffer.alloc(size, 0)),
  }
})

import { generateId } from "../../../src/schema/id.js"

describe("generateId retry logic", () => {
  it("bumps to longer hash after collisions exhaust base length", () => {
    // All 10 retries at length 4 produce "is-0000" (blocked), bumps to length 5
    const existing = new Set(["is-0000"])
    const id = generateId("is", existing)
    expect(id).toBe("is-00000")
  })

  it("throws after exhausting all 30 retry attempts", () => {
    // Block candidates at all three length bumps (4, 5, 6)
    const existing = new Set(["is-0000", "is-00000", "is-000000"])
    expect(() => {
      generateId("is", existing)
    }).toThrow(/Failed to generate unique ID/)
  })
})
