import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { success } from "../output.js"

const DEFAULT_CONFIG = {
  default_status: "backlog",
  statuses: [
    { name: "backlog" },
    { name: "on_deck" },
    { name: "in_progress" },
    { name: "review" },
    { name: "closed", terminal: true },
    { name: "wont_fix", terminal: true },
  ],
  enforce_blockers: ["in_progress", "review", "closed"],
  labels: ["bug", "feature", "security", "backend", "frontend"],
}

async function writeIfMissing(path: string, content: string): Promise<void> {
  try {
    await writeFile(path, content, { flag: "wx" })
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err
  }
}

export async function init(cwd: string): Promise<void> {
  const memDir = join(cwd, ".mem")
  const configPath = join(memDir, "config.json")
  const issuesPath = join(memDir, "issues.jsonl")

  await mkdir(memDir, { recursive: true })

  await writeIfMissing(
    configPath,
    JSON.stringify(DEFAULT_CONFIG, null, 2) + "\n",
  )
  await writeIfMissing(issuesPath, "")

  success()
}
