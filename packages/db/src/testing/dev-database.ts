import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { eq, inArray } from "drizzle-orm";
import { connect } from "../database.ts";
import type { Database } from "../lease.ts";
import { alerts, changes, companies, snapshots, sources } from "../schema.ts";

// Read from the dev file only, so a URL left in the shell can't point the tests at prod.
const envFile = new URL("../../.env.local", import.meta.url);
export const devUrl = existsSync(envFile)
  ? parseEnv(readFileSync(envFile, "utf8")).DATABASE_URL_UNPOOLED
  : undefined;

export type NewSource = Partial<typeof sources.$inferInsert>;

// A hidden company of its own for every test file, so real sources are never touched.
export class TestCompany {
  readonly name = `integration-test-${crypto.randomUUID()}`;
  readonly db = connect(devUrl ?? "postgresql://skipped:skipped@localhost/skipped");
  private id = 0;

  async create(): Promise<void> {
    const [company] = await this.db
      .insert(companies)
      .values({ slug: this.name, name: this.name, website: "https://example.com", isHidden: true })
      .returning({ id: companies.id });
    this.id = company!.id;
  }

  async remove(): Promise<void> {
    if (this.id === 0) return;
    await this.removeSources();
    await this.db.delete(companies).where(eq(companies.id, this.id));
  }

  // Due far in the past, so these rows are always claimed before the real sources.
  async addSources(rows: NewSource[], db: Database = this.db): Promise<number[]> {
    const added = await db
      .insert(sources)
      .values(
        rows.map((row, minute) => {
          const url = `https://${this.name}.example/${crypto.randomUUID()}`;
          const nextCheckAt = new Date(Date.UTC(2000, 0, 1, 0, minute));
          return { companyId: this.id, url, normalizedUrl: url, kind: "pricing" as const, nextCheckAt, ...row };
        }),
      )
      .returning({ id: sources.id });
    return added.map(({ id }) => id);
  }

  async removeSources(): Promise<void> {
    const own = this.db.select({ id: sources.id }).from(sources).where(eq(sources.companyId, this.id));
    await this.db.batch([
      this.db.update(sources).set({ baselineSnapshotId: null }).where(eq(sources.companyId, this.id)),
      this.db.delete(alerts).where(inArray(alerts.sourceId, own)),
      this.db.delete(changes).where(inArray(changes.sourceId, own)),
      this.db.delete(snapshots).where(inArray(snapshots.sourceId, own)),
      this.db.delete(sources).where(eq(sources.companyId, this.id)),
    ]);
  }
}
