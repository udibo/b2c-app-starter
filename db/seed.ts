/**
 * The demo's example notes, which `deno task demo` writes when it creates its
 * own database. Production never runs it: a person starts with no notes until
 * they write one. Delete it with `demo.ts`.
 *
 * @module
 */

import { drizzle } from "drizzle-orm/node-postgres";

import { notes } from "./schema.ts";

/**
 * The people the demo registers in its stand-in tenant, by user id. The seed
 * writes each one's notes under that same id, which is their `sub` claim.
 */
export const DEMO_PEOPLE = ["ada", "ben"] as const;

/** One demo person's user id. */
export type DemoPerson = (typeof DEMO_PEOPLE)[number];

/** The example notes, in the order each person's list shows them. */
export const DEMO_NOTES: readonly {
  id: string;
  subject: DemoPerson;
  title: string;
  body: string;
}[] = [
  {
    id: "5b0e3d4c-2f7a-4c1e-9a64-0d3c8a1f2e01",
    subject: "ada",
    title: "Reading list",
    body: "Notes on the analytical engine\nA history of looms",
  },
  {
    id: "5b0e3d4c-2f7a-4c1e-9a64-0d3c8a1f2e02",
    subject: "ada",
    title: "Weekend plans",
    body: "Walk by the river, then finish the reading list.",
  },
  {
    id: "5b0e3d4c-2f7a-4c1e-9a64-0d3c8a1f2e03",
    subject: "ben",
    title: "Groceries",
    body: "Bread, apples, coffee",
  },
  {
    id: "5b0e3d4c-2f7a-4c1e-9a64-0d3c8a1f2e04",
    subject: "ben",
    title: "Gift ideas",
    body: "A notebook and a good pen.",
  },
];

/** Writes the example notes to the database at `url`, leaving any already there. */
export async function seedDatabase(url: string): Promise<void> {
  const db = drizzle({ connection: url, casing: "snake_case" });
  const start = Date.now() - DEMO_NOTES.length * 1_000;
  try {
    await db.insert(notes).values(
      DEMO_NOTES.map((note, index) => ({
        ...note,
        createdAt: new Date(start + index * 1_000),
      })),
    ).onConflictDoNothing();
  } finally {
    await db.$client.end();
  }
}

if (import.meta.main) {
  const url = Deno.env.get("DATABASE_URL");
  if (!url) throw new Error("DATABASE_URL is not set. See the README.");
  await seedDatabase(url);
  console.log("Example notes written.");
}
