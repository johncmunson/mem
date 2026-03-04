import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // Potential future optimizations if test performance becomes an issue:
    // pool: "threads",
    // isolate: false,
  },
})
