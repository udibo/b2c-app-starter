/**
 * This app's own domain data — the half Udibo knows nothing about. Replace it
 * with yours.
 *
 * Two shapes are worth carrying over. A note belongs to a **subject** — the
 * `sub` claim, which is the person's user id in your tenant, and the join
 * between your rows and the tenant's accounts. And one table holds every
 * person's rows together, so **every read filters by owner**. In a consumer
 * product that filter is the whole authorization model: drop it once and one
 * person reads another's notes.
 *
 * @module
 */

import { asc, eq } from "drizzle-orm";

import { db } from "@/db/mod.ts";
import { notes } from "@/db/schema.ts";

/** One note, owned by exactly one person. */
export interface Note {
  id: string;
  subject: string;
  title: string;
  published: boolean;
}

const STARTERS = ["First note", "Shopping list"];

function toNote(row: typeof notes.$inferSelect): Note {
  return {
    id: row.id,
    subject: row.subject,
    title: row.title,
    published: row.published,
  };
}

async function ownNotes(subject: string): Promise<Note[]> {
  const rows = await db.select().from(notes).where(eq(notes.subject, subject))
    .orderBy(asc(notes.createdAt), asc(notes.id));
  return rows.map(toNote);
}

/**
 * The person's own notes, provisioning the starter set the first time this app
 * sees them — a real app does this when it learns an account exists. Safe under
 * concurrent first requests: the starter ids are deterministic, so a second
 * insert of the same set is a no-op rather than a duplicate.
 */
export async function notesFor(subject: string): Promise<Note[]> {
  const own = await ownNotes(subject);
  if (own.length > 0) return own;
  await db.insert(notes).values(STARTERS.map((title, index) => ({
    id: `${subject}-${index + 1}`,
    subject,
    title,
  }))).onConflictDoNothing();
  return await ownNotes(subject);
}

/** Adds a note to the person's own set and returns it. */
export async function addNote(subject: string, title: string): Promise<Note> {
  await notesFor(subject);
  const [row] = await db.insert(notes).values({
    id: `${subject}-${crypto.randomUUID()}`,
    subject,
    title,
  }).returning();
  return toNote(row);
}

/**
 * The note with this id, or `undefined` — from every person's rows, so the
 * caller is the one that has to check the owner. Never provisions anything.
 */
export async function findNote(noteId: string): Promise<Note | undefined> {
  const [row] = await db.select().from(notes).where(eq(notes.id, noteId));
  return row ? toNote(row) : undefined;
}

/** Marks a note published and returns it in its new state. */
export async function publishNote(note: Note): Promise<Note> {
  const [row] = await db.update(notes).set({ published: true }).where(
    eq(notes.id, note.id),
  ).returning();
  return toNote(row);
}
