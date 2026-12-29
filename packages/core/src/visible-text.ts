// Text of other sites can hide or reverse what follows it with invisible characters.
export function withoutControlCharacters(text: string): string {
  return text.replace(/[^\P{C}\n]/gu, "");
}
