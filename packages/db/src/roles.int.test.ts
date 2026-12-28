import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { connect } from "./database.ts";
import { devUrl } from "./testing/dev-database.ts";

const TABLES = ["alerts", "changes", "companies", "runs", "snapshots", "sources"];
const ROLES = ["backup_reader", "pipeline_writer", "web_reader"];

// Everything a role may do. A right that is missing here or in the database fails the test, so a new table needs a decision.
const EXPECTED: Record<string, Record<string, string>> = {
  pipeline_writer: {
    alerts: "INSERT, SELECT, UPDATE",
    changes: "INSERT, SELECT, UPDATE",
    companies: "SELECT",
    runs: "INSERT, SELECT, UPDATE",
    snapshots: "INSERT, SELECT, UPDATE",
    sources: "SELECT, UPDATE",
  },
  web_reader: { changes: "SELECT", companies: "SELECT", runs: "SELECT", sources: "SELECT" },
  backup_reader: Object.fromEntries(
    [...TABLES, "__drizzle_migrations"].flatMap((table) => [
      [table, "SELECT"],
      [`${table}_id_seq`, "SELECT"],
    ]),
  ),
};

describe.skipIf(!devUrl)("database roles on Neon dev", { timeout: 60_000 }, () => {
  const db = connect(devUrl ?? "postgresql://skipped:skipped@localhost/skipped");

  it("have exactly the rights they need", async () => {
    const { rows } = await db.execute<{ role: string; object: string; rights: string }>(sql`
      SELECT coalesce(pg_roles.rolname, 'everyone') AS role, pg_class.relname AS object,
        string_agg(acl.privilege_type, ', ' ORDER BY acl.privilege_type) AS rights
      FROM pg_class
      JOIN pg_namespace ON pg_namespace.oid = pg_class.relnamespace AND nspname IN ('public', 'drizzle')
      CROSS JOIN LATERAL (
        SELECT * FROM aclexplode(pg_class.relacl)
        UNION ALL
        SELECT column_acl.* FROM pg_attribute, aclexplode(pg_attribute.attacl) column_acl WHERE attrelid = pg_class.oid
      ) acl
      LEFT JOIN pg_roles ON pg_roles.oid = acl.grantee
      WHERE acl.grantee = 0 OR pg_roles.rolname IN ('backup_reader', 'pipeline_writer', 'web_reader')
      GROUP BY 1, 2
    `);
    const actual: typeof EXPECTED = {};
    for (const { role, object, rights } of rows) (actual[role] ??= {})[object] = rights;
    expect(actual).toEqual(EXPECTED);
  });

  it("can't become more than they are", async () => {
    const { rows } = await db.execute(sql`
      SELECT rolname FROM pg_roles
      WHERE rolname IN ('backup_reader', 'pipeline_writer', 'web_reader')
        AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication)
        AND NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member = pg_roles.oid)
        AND NOT has_schema_privilege(rolname, 'public', 'CREATE')
      ORDER BY rolname
    `);
    expect(rows.map(({ rolname }) => rolname)).toEqual(ROLES);
  });

  it("stop a query of the website after 3 seconds", async () => {
    const { rows } = await db.execute(sql`SELECT rolconfig FROM pg_roles WHERE rolname = 'web_reader'`);
    expect(rows).toEqual([{ rolconfig: ["statement_timeout=3s"] }]);
  });
});
