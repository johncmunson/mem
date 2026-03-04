export function success(): void {
  process.stdout.write(JSON.stringify({ success: true }) + "\n")
}

export function error(code: string, message: string): void {
  process.stderr.write(JSON.stringify({ error: code, message }) + "\n")
}
