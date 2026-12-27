export const MAX_ERROR_LENGTH = 1_000;

// Drizzle puts the whole query in the message and the reason in the cause.
export function messageOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error).slice(0, MAX_ERROR_LENGTH);
  const cause = error.cause instanceof Error ? `${error.cause.message}: ` : "";
  return `${cause}${error.message}`.slice(0, MAX_ERROR_LENGTH);
}
