import { readFile, appendFile, writeFile } from "node:fs/promises"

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

export async function writeLines(path: string, objs: unknown[]): Promise<void> {
  const content = objs.map((o) => JSON.stringify(o)).join("\n")
  await writeFile(path, objs.length > 0 ? content + "\n" : "")
}
