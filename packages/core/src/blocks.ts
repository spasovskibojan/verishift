import type { Block } from "./canonicalize.ts";
import { withoutMatches } from "./multiset.ts";
import { normalizeText } from "./normalize.ts";
import { findPlans } from "./page-sections.ts";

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
  // Sorted, so a page that only reshuffles its footnotes or reviews keeps its fingerprint. Only the order of the plans
  // counts: a feature that moves behind another plan belongs to that plan.
  const isInPlans = findPlans(blocks);
  const plans = blockHashes.filter((_, index) => isInPlans[index]);
  const contentHash = await sha256([...[...blockHashes].sort(), "plans", ...plans].join("\n"));
  return { contentHash, blockHashes };
}

export interface BlockChanges {
  removed: string[];
  added: string[];
}

// Ignores the order of the blocks, but counts how often each one appears.
export function compareBlocks(before: readonly string[], after: readonly string[]): BlockChanges {
  const hashOf = (hash: string) => hash;
  return { removed: withoutMatches(before, after, hashOf), added: withoutMatches(after, before, hashOf) };
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
