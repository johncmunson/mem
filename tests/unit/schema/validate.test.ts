import { describe, it, expect } from "vitest"
import {
  validateTitle,
  validateDescription,
  validatePriority,
  validateStatus,
  validateEpicRef,
} from "../../../src/schema/validate.js"
import { MemError } from "../../../src/errors.js"
import type { Config, Entity } from "../../../src/schema/types.js"

const config: Config = {
  default_status: "backlog",
  statuses: [
    { name: "backlog" },
    { name: "in_progress" },
    { name: "closed", terminal: true },
  ],
}

function expectMemError(fn: () => void, code: string): void {
  try {
    fn()
    expect.fail("Expected MemError to be thrown")
  } catch (err) {
    expect(err).toBeInstanceOf(MemError)
    expect((err as MemError).code).toBe(code)
  }
}

describe("validateTitle", () => {
  it("accepts a valid title", () => {
    expect(() => {
      validateTitle("Valid title")
    }).not.toThrow()
  })

  it("rejects an empty string", () => {
    expectMemError(() => {
      validateTitle("")
    }, "VALIDATION_ERROR")
  })

  it("rejects a title exceeding 300 characters", () => {
    expectMemError(() => {
      validateTitle("x".repeat(301))
    }, "VALIDATION_ERROR")
  })

  it("accepts a title of exactly 300 characters", () => {
    expect(() => {
      validateTitle("x".repeat(300))
    }).not.toThrow()
  })
})

describe("validateDescription", () => {
  it("accepts a valid description", () => {
    expect(() => {
      validateDescription("Some details")
    }).not.toThrow()
  })

  it("rejects a description exceeding 2500 characters", () => {
    expectMemError(() => {
      validateDescription("x".repeat(2501))
    }, "VALIDATION_ERROR")
  })

  it("accepts a description of exactly 2500 characters", () => {
    expect(() => {
      validateDescription("x".repeat(2500))
    }).not.toThrow()
  })
})

describe("validatePriority", () => {
  it("accepts values 0 through 4", () => {
    for (let i = 0; i <= 4; i++) {
      expect(() => {
        validatePriority(i)
      }).not.toThrow()
    }
  })

  it("rejects negative values", () => {
    expectMemError(() => {
      validatePriority(-1)
    }, "VALIDATION_ERROR")
  })

  it("rejects values above 4", () => {
    expectMemError(() => {
      validatePriority(5)
    }, "VALIDATION_ERROR")
  })

  it("rejects non-integer values", () => {
    expectMemError(() => {
      validatePriority(2.5)
    }, "VALIDATION_ERROR")
  })
})

describe("validateStatus", () => {
  it("accepts a configured status name", () => {
    expect(() => {
      validateStatus("backlog", config)
    }).not.toThrow()
    expect(() => {
      validateStatus("closed", config)
    }).not.toThrow()
  })

  it("rejects an unknown status name", () => {
    expectMemError(() => {
      validateStatus("nonexistent", config)
    }, "VALIDATION_ERROR")
  })
})

describe("validateEpicRef", () => {
  const entities: Entity[] = [
    {
      type: "epic",
      id: "ep-1234",
      title: "Test Epic",
      created_at: "2025-01-01T00:00:00Z",
    },
  ]

  it("accepts a valid epic reference", () => {
    expect(() => {
      validateEpicRef("ep-1234", entities)
    }).not.toThrow()
  })

  it("rejects a non-existent epic reference", () => {
    expectMemError(() => {
      validateEpicRef("ep-9999", entities)
    }, "REFERENCE_NOT_FOUND")
  })

  it("rejects a reference to an issue (not an epic)", () => {
    const withIssue: Entity[] = [
      ...entities,
      {
        type: "issue",
        id: "is-5678",
        title: "Test Issue",
        status: "backlog",
        priority: 4,
        created_at: "2025-01-01T00:00:00Z",
      },
    ]
    expectMemError(() => {
      validateEpicRef("is-5678", withIssue)
    }, "REFERENCE_NOT_FOUND")
  })
})
