import { describe, it, expect } from "vitest"
import { MemError } from "../../src/errors.js"

describe("MemError", () => {
  it("has code and message properties", () => {
    const err = new MemError("NOT_INITIALIZED", "Run mem init first")
    expect(err.code).toBe("NOT_INITIALIZED")
    expect(err.message).toBe("Run mem init first")
  })

  it("is an instance of Error", () => {
    const err = new MemError("VALIDATION_ERROR", "Invalid field")
    expect(err).toBeInstanceOf(Error)
  })

  it("has name set to MemError", () => {
    const err = new MemError("INPUT_ERROR", "Bad input")
    expect(err.name).toBe("MemError")
  })
})
