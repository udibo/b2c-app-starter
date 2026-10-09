/**
 * This app's own domain data — the half Udibo knows nothing about. Replace it
 * with yours.
 *
 * Two shapes are worth carrying over. A note belongs to a **subject** — the
 * `sub` claim, which is the person's user id in your tenant, and the join
 * between your rows and the tenant's accounts. And one table holds every
 * person's rows together, so **every read and every write filters by owner**.
 * In a consumer product that filter is the whole authorization model: drop it
 * once and one person reads, edits or deletes another's notes.
 *
 * @module
 */

import { and, asc, eq } from "drizzle-orm";

import { db } from "@/db/mod.ts";
import { notes } from "@/db/schema.ts";

/** One note, owned by exactly one person. */
export interface Note {
  id: string;
  subject: string;
  title: string;
  body: string;
  published: boolean;
}

/** What an edit may change; a field left out keeps its current value. */
export interface NoteChanges {
  title?: string;
  body?: string;
}

function toNote(row: typeof notes.$inferSelect): Note {
  return {
    id: row.id,
    subject: row.subject,
    title: row.title,
    body: row.body,
    published: row.published,
  };
}

/**
 * The person's own notes, oldest first. Only reads: a person this app has
 * never seen has no notes until they write one.
 */
export async function notesFor(subject: string): Promise<Note[]> {
  const rows = await db.select().from(notes).where(eq(notes.subject, subject))
    .orderBy(asc(notes.createdAt), asc(notes.id));
  return rows.map(toNote);
}

/** Adds a note to the person's own set, under a random id, and returns it. */
export async function addNote(
  subject: string,
  fields: { title: string; body: string },
): Promise<Note> {
  const [row] = await db.insert(notes).values({
    id: crypto.randomUUID(),
    subject,
    title: fields.title,
    body: fields.body,
  }).returning();
  return toNote(row);
}

/**
 * The note with this id, or `undefined` — from every person's rows, so the
 * caller is the one that has to check the owner.
 */
export async function findNote(noteId: string): Promise<Note | undefined> {
  const [row] = await db.select().from(notes).where(eq(notes.id, noteId));
  return row ? toNote(row) : undefined;
}

/**
 * Applies `changes` to the person's own note and returns it, or `undefined`
 * when they own no note with this id — whether it is another person's or does
 * not exist, so the caller answers both alike.
 */
export async function updateNote(
  subject: string,
  noteId: string,
  changes: NoteChanges,
): Promise<Note | undefined> {
  const [row] = await db.update(notes).set(changes).where(
    and(eq(notes.id, noteId), eq(notes.subject, subject)),
  ).returning();
  return row ? toNote(row) : undefined;
}

/**
 * Deletes the person's own note. `false` when they own no note with this id —
 * whether it is another person's or does not exist.
 */
export async function deleteNote(
  subject: string,
  noteId: string,
): Promise<boolean> {
  const rows = await db.delete(notes).where(
    and(eq(notes.id, noteId), eq(notes.subject, subject)),
  ).returning({ id: notes.id });
  return rows.length > 0;
}

/**
 * Marks the person's own note published and returns it in its new state, or
 * `undefined` when they own no note with this id — including one deleted since
 * the caller last read it.
 */
export async function publishNote(
  subject: string,
  noteId: string,
): Promise<Note | undefined> {
  const [row] = await db.update(notes).set({ published: true }).where(
    and(eq(notes.id, noteId), eq(notes.subject, subject)),
  ).returning();
  return row ? toNote(row) : undefined;
}
