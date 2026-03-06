#!/usr/bin/env node

import { init } from "./commands/init.js"
import { create } from "./commands/create.js"
import { list } from "./commands/list.js"
import { show } from "./commands/show.js"
import { del } from "./commands/delete.js"
import { set } from "./commands/set.js"
import { move } from "./commands/move.js"
import { add } from "./commands/add.js"
import { remove } from "./commands/remove.js"
import { link, unlink } from "./commands/link.js"
import { update } from "./commands/update.js"
import { stats } from "./commands/stats.js"
import { search } from "./commands/search.js"
import { count } from "./commands/count.js"
import { error } from "./output.js"

const args = process.argv.slice(2)
const command = args[0]

switch (command) {
  case "init":
    await init(process.cwd())
    break
  case "create":
    await create(process.cwd(), args[1], args.slice(2))
    break
  case "list":
    await list(process.cwd(), args[1], args.slice(2))
    break
  case "show":
    await show(process.cwd(), args[1], args.slice(2))
    break
  case "delete":
    await del(process.cwd(), args[1], args.slice(2))
    break
  case "set":
    await set(process.cwd(), args[1], args.slice(2))
    break
  case "move":
    await move(process.cwd(), args.slice(1))
    break
  case "add":
    await add(process.cwd(), args[1], args.slice(2))
    break
  case "remove":
    await remove(process.cwd(), args[1], args.slice(2))
    break
  case "link":
    await link(process.cwd(), args.slice(1))
    break
  case "unlink":
    await unlink(process.cwd(), args.slice(1))
    break
  case "update":
    await update(process.cwd(), args[1], args.slice(2))
    break
  case "stats":
    await stats(process.cwd())
    break
  case "search":
    await search(process.cwd(), args.slice(1))
    break
  case "count":
    await count(process.cwd(), args.slice(1))
    break
  default:
    error("UNKNOWN_COMMAND", `Unknown command: ${command ?? ""}`)
    process.exitCode = 1
}
