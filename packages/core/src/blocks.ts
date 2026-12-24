import type { Block } from "./canonicalize.ts";
import { normalizeText } from "./normalize.ts";

export interface Fingerprint {
  contentHash: string;
  // Same order as the blocks, so a hash leads back to its text.
  blockHashes: string[];
}

export async function fingerprint(blocks: readonly Block[]): Promise<Fingerprint> {
  const normalized = blocks.map(({ heading, text }) => ({ heading: normalizeText(heading), text: normalizeText(text) }));
  const blockHashes = await Promise.all(
    normalized.map(({ heading, text }, index) => {
      if (text) return sha256(JSON.stringify([heading, text]));
      // A feature that is only a heading says nothing without the heading above it.
      return sha256(JSON.stringify([heading, text, normalized[index - 1]?.heading ?? ""]));
    }),
  );
  // Sorted, so a page that only reshuffles its blocks keeps its fingerprint.
  const contentHash = await sha256([...blockHashes].sort().join("\n"));
  return { contentHash, blockHashes };
}

export interface BlockChanges {
  removed: string[];
  added: string[];
}

// Ignores the order of the blocks, but counts how often each one appears.
export function compareBlocks(before: readonly string[], after: readonly string[]): BlockChanges {
  return { removed: withoutMatches(before, after), added: withoutMatches(after, before) };
}

function withoutMatches(hashes: readonly string[], others: readonly string[]): string[] {
  const available = new Map<string, number>();
  for (const hash of others) available.set(hash, (available.get(hash) ?? 0) + 1);

  return hashes.filter((hash) => {
    const count = available.get(hash) ?? 0;
    if (count > 0) available.set(hash, count - 1);
    return count === 0;
  });
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
