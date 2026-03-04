import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import type { MockInstance } from "vitest"
import { data, success, error } from "../../src/output.js"

describe("output", () => {
  let stdoutSpy: MockInstance
  let stderrSpy: MockInstance

  beforeEach(() => {
    stdoutSpy = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true)
    stderrSpy = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe("data", () => {
    it("writes { data: payload } as JSON to stdout", () => {
      data({ id: "is-1234" })
      expect(stdoutSpy).toHaveBeenCalledWith(
        JSON.stringify({ data: { id: "is-1234" } }) + "\n",
      )
    })

    it("works with nested payloads", () => {
      data({ id: "ep-abcd", extra: [1, 2] })
      expect(stdoutSpy).toHaveBeenCalledWith(
        JSON.stringify({ data: { id: "ep-abcd", extra: [1, 2] } }) + "\n",
      )
    })
  })

  describe("success", () => {
    it("writes { success: true } to stdout", () => {
      success()
      expect(stdoutSpy).toHaveBeenCalledWith(
        JSON.stringify({ success: true }) + "\n",
      )
    })
  })

  describe("error", () => {
    it("writes { error, message } to stderr", () => {
      error("NOT_FOUND", "Entity not found")
      expect(stderrSpy).toHaveBeenCalledWith(
        JSON.stringify({ error: "NOT_FOUND", message: "Entity not found" }) +
          "\n",
      )
    })
  })
})
