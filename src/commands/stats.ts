import { loadConfig } from "../core/config.js"
import { getTerminalStatuses } from "../core/query.js"
import { MemError } from "../errors.js"
import { data } from "../output.js"
import { error } from "../output.js"
import { loadAll, findByType } from "../store/store.js"
import type { Issue, Epic } from "../schema/types.js"

export async function stats(cwd: string): Promise<void> {
  try {
    const config = await loadConfig(cwd)
    const entities = await loadAll(cwd)
    const issues = findByType<Issue>(entities, "issue")
    const epics = findByType<Epic>(entities, "epic")

    const by_status: Record<string, number> = {}
    for (const s of config.statuses) {
      by_status[s.name] = 0
    }
    for (const issue of issues) {
      by_status[issue.status] = (by_status[issue.status] ?? 0) + 1
    }

    const terminal = getTerminalStatuses(config)
    let allTerminalCount = 0
    for (const epic of epics) {
      const children = issues.filter((i) => i.epic_id === epic.id)
      const allTerminal =
        children.length === 0 || children.every((i) => terminal.has(i.status))
      if (allTerminal) allTerminalCount++
    }

    data({
      issues: {
        total: issues.length,
        by_status,
      },
      epics: {
        total: epics.length,
        all_terminal: allTerminalCount,
      },
    })
  } catch (err) {
    if (err instanceof MemError) {
      error(err.code, err.message)
      process.exitCode = 1
    } else {
      throw err
    }
  }
}
