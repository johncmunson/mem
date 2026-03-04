import { join } from "node:path"
import { execFile } from "node:child_process"
import { appendFile } from "node:fs/promises"
import { promisify } from "node:util"

const execFileAsync = promisify(execFile)

const CLI_PATH = join(import.meta.dirname, "../../dist/index.js")

export async function runMem(
  args: string[],
  cwd: string,
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  try {
    const { stdout, stderr } = await execFileAsync(
      "node",
      [CLI_PATH, ...args],
      { cwd },
    )
    return { stdout, stderr, exitCode: 0 }
  } catch (err) {
    const e = err as { stdout: string; stderr: string; code: number }
    return { stdout: e.stdout, stderr: e.stderr, exitCode: e.code }
  }
}

export function parseStderr(stderr: string): {
  error: string
  message: string
} {
  const lines = stderr.split("\n")
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]?.trim() ?? ""
    if (line.startsWith("{")) {
      return JSON.parse(line) as { error: string; message: string }
    }
  }
  throw new Error(`No JSON found in stderr: ${stderr}`)
}

export function writeEntity(testDir: string, entity: Record<string, unknown>) {
  return appendFile(
    join(testDir, ".mem", "issues.jsonl"),
    JSON.stringify(entity) + "\n",
  )
}
