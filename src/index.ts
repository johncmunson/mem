#!/usr/bin/env node

import { init } from "./commands/init.js"
import { error } from "./output.js"

const args = process.argv.slice(2)
const command = args[0]

switch (command) {
  case "init":
    await init(process.cwd())
    break
  default:
    error("UNKNOWN_COMMAND", `Unknown command: ${command ?? ""}`)
    process.exitCode = 1
}
