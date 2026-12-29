import {
  type Block,
  canonicalize,
  checkQuality,
  compareBlocks,
  describeChange,
  type Fingerprint,
  fingerprint,
} from "@verishift/core";
import type { ChangeDetails } from "../schema.ts";

export interface PageCopy {
  takenAt: Date;
  html: string;
}

// The copies in a row that show the same version of a page.
export interface OldVersion extends Fingerprint {
  blocks: Block[];
  firstSeenAt: Date;
  lastSeenAt: Date;
  copies: number;
}

export interface OldChange {
  before: OldVersion;
  after: OldVersion;
  // Hashes of the blocks that only one of the two has.
  changedBlocks: string[];
  details: ChangeDetails;
}

// The versions that a page had, from its copies in the order of time. Copies without prices are left out, and so is a
// version that was seen once between two equal ones: our own checks would call it an A/B test.
export async function toVersions(copies: readonly PageCopy[]): Promise<OldVersion[]> {
  const versions: OldVersion[] = [];
  for (const { takenAt, html } of copies) {
    const blocks = canonicalize(html);
    if (!checkQuality(blocks).useful) continue;

    const { contentHash, blockHashes } = await fingerprint(blocks);
    if (versions.at(-1)?.copies === 1 && versions.at(-2)?.contentHash === contentHash) versions.pop();
    const latest = versions.at(-1);
    if (latest?.contentHash === contentHash) {
      latest.lastSeenAt = takenAt;
      latest.copies++;
    } else versions.push({ contentHash, blockHashes, blocks, firstSeenAt: takenAt, lastSeenAt: takenAt, copies: 1 });
  }
  return versions;
}

export function toChanges(versions: readonly OldVersion[]): OldChange[] {
  return versions.slice(1).map((after, index) => {
    const before = versions[index]!;
    const { removed, added } = compareBlocks(before.blockHashes, after.blockHashes);
    const { sections, reordered, claims } = describeChange(before.blocks, after.blocks);
    return { before, after, changedBlocks: [...removed, ...added], details: { sections, reordered, claims } };
  });
}
