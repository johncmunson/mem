import { describe, it, expect } from "vitest"
import { generateId, computeBaseLength } from "../../../src/schema/id.js"

describe("computeBaseLength", () => {
  it("returns 4 (minimum) for 0 existing entities", () => {
    expect(computeBaseLength(0)).toBe(4)
  })

  it("returns 4 for small counts", () => {
    expect(computeBaseLength(100)).toBe(4)
  })

  it("returns 4 for counts well under the threshold", () => {
    // N = 36^4 = 1,679,616; n=1500 is safely below 50% collision prob
    expect(computeBaseLength(1500)).toBe(4)
  })

  it("returns 5 when count exceeds threshold for length 4", () => {
    // n=1600 safely pushes P above 0.50
    expect(computeBaseLength(1600)).toBe(5)
  })
})

describe("generateId", () => {
  it("generates an ID with the correct prefix for epics", () => {
    const id = generateId("ep", new Set())
    expect(id).toMatch(/^ep-[a-z0-9]{4,}$/)
  })

  it("generates an ID with the correct prefix for issues", () => {
    const id = generateId("is", new Set())
    expect(id).toMatch(/^is-[a-z0-9]{4,}$/)
  })

  it("generates unique IDs across repeated calls", () => {
    const ids = new Set<string>()
    const existing = new Set<string>()
    for (let i = 0; i < 100; i++) {
      const id = generateId("is", existing)
      ids.add(id)
      existing.add(id)
    }
    expect(ids.size).toBe(100)
  })

  it("avoids collisions with existing IDs", () => {
    const existing = new Set(["is-aaaa", "is-bbbb", "is-cccc"])
    const id = generateId("is", existing)
    expect(existing.has(id)).toBe(false)
  })
})
