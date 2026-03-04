import { randomBytes } from "node:crypto"

const MIN_HASH_LENGTH = 4
const MAX_COLLISION_PROB = 0.5
const RETRIES_PER_LENGTH = 10
const MAX_LENGTH_BUMPS = 3

export function computeBaseLength(n: number): number {
  let L = MIN_HASH_LENGTH
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- intentional infinite loop with early return
  while (true) {
    const N = 36 ** L
    const p = 1 - Math.exp(-(n * n) / (2 * N))
    if (p <= MAX_COLLISION_PROB) return L
    L++
  }
}

function randomBase36(length: number): string {
  const bytes = randomBytes(length * 2)
  let result = ""
  for (const b of bytes) {
    result += (b % 36).toString(36)
  }
  return result.slice(0, length)
}

export function generateId(prefix: string, existingIds: Set<string>): string {
  const baseLength = computeBaseLength(existingIds.size)

  for (let bump = 0; bump < MAX_LENGTH_BUMPS; bump++) {
    const length = baseLength + bump
    for (let attempt = 0; attempt < RETRIES_PER_LENGTH; attempt++) {
      const candidate = `${prefix}-${randomBase36(length)}`
      if (!existingIds.has(candidate)) return candidate
    }
  }

  throw new Error(
    `Failed to generate unique ID after ${String(RETRIES_PER_LENGTH * MAX_LENGTH_BUMPS)} attempts`,
  )
}
