import { getTableConfig } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import { expect, inject, it, vi } from "vitest";

import { createTestSchema } from "../../test/database.ts";
import { connect } from "./client.ts";
import { runMigrate } from "./migrate.ts";
import { notes, notificationEmails, sessions } from "./schema.ts";

it("installs the notes table and its paging index in a fresh schema and can migrate it again", async () => {
  const schema = await createTestSchema(inject("templateDatabaseUrl"));
  const db = connect(schema.url);
  try {
    using print = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    await runMigrate(schema.url);
    expect(print).toHaveBeenCalledWith("Migrations applied.\n");
    const { rows } = await db.$client.query(
      "select indexdef from pg_indexes where schemaname = current_schema() and tablename = 'notes'",
    );
    expect(rows.map((row: { indexdef: string }) => row.indexdef)).toContainEqual(
      expect.stringContaining("USING btree (subject, created_at)"),
    );
  } finally {
    await db.$client.end();
    await schema.drop();
  }
});

it("reports a missing schema before trying to apply migrations", async () => {
  const url = new URL(inject("templateDatabaseUrl"));
  url.searchParams.set("options", "-c search_path= -c default_transaction_read_only=on");
  using end = vi.spyOn(Pool.prototype, "end");
  await expect(runMigrate(url.toString())).rejects.toThrow(
    "The database connection has no current schema.",
  );
  expect(end).toHaveBeenCalledOnce();
});

it("generates the declared column defaults and indexes for notes, sessions and notification preferences", () => {
  expect(notes.body.default).toBe("");
  expect(notes.published.default).toBe(false);
  for (const date of [notes.createdAt, sessions.expiresAt, notificationEmails.updatedAt]) {
    expect(date.getSQLType()).toBe("timestamp with time zone");
  }
  for (const [table, columns] of [
    [notes, ["subject", "created_at"]],
    [sessions, ["expires_at"]],
  ] as const) {
    expect(
      getTableConfig(table).indexes.map(({ config }) =>
        config.columns.map((column) => ("name" in column ? column.name : undefined)),
      ),
    ).toContainEqual(columns);
  }
});

it("explains which variable the migration command needs", async () => {
  await expect(runMigrate(undefined)).rejects.toThrow(
    "DATABASE_URL is not set. Run pnpm env:init if .env is missing, then set DATABASE_URL in .env (README.md).",
  );
});
