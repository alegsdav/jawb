/**
 * The normalised form two texts are compared by when they are "the same fact": lowercase, apostrophes straightened,
 * whitespace collapsed, trailing punctuation removed, and a leading first-person "I " or "I've " removed. Shared by the
 * server's de-duplication (memory.ts) and About Me's mirror check (aboutMeTree.ts), so both agree.
 */
export function normalizeForDedupe(text: string): string {
  const trimEnd = (s: string) => s.replace(/[\s.,;:!?]+$/, "");
  const body = trimEnd(text.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, " ").trim());
  return trimEnd(body.replace(/^i(?:'ve)?\s+/, ""));
}
