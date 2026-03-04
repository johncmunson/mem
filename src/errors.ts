export class MemError extends Error {
  override name = "MemError"

  constructor(
    public code: string,
    message: string,
  ) {
    super(message)
  }
}
