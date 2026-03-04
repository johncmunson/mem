import { readFile, appendFile } from "node:fs/promises"

export async function readLines(path: string): Promise<unknown[]> {
  const content = await readFile(path, "utf-8")
  return content
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as unknown)
}

export async function appendLine(path: string, obj: unknown): Promise<void> {
  await appendFile(path, JSON.stringify(obj) + "\n")
}
