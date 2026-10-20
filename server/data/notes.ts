/**
 * This app's own domain data. Replace it with yours, and keep the two shapes
 * worth keeping: a note belongs to a subject, the person's user id in your
 * tenant, and one table holds every person's rows, so every read and every
 * write that names a note filters by its owner in the statement itself. In a
 * consumer product that filter is the whole authorization model.
 *
 * @module
 */

import { randomUUID } from "node:crypto";

import { and, asc, eq } from "drizzle-orm";

import type { Database } from "../db/client.ts";
import { notes } from "../db/schema.ts";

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

/**
 * The note queries the API runs. Every one that names a note takes the
 * caller's subject and answers `undefined` (or `false`) alike for another
 * person's note and for one that does not exist.
 */
export interface NoteStore {
  /** The person's own notes, oldest first. It only reads. */
  forSubject(subject: string): Promise<Note[]>;
  /** Adds a note to the person's own set under a new random id. */
  add(subject: string, fields: { title: string; body: string }): Promise<Note>;
  /** The person's own note with this id. */
  find(subject: string, noteId: string): Promise<Note | undefined>;
  /** Applies `changes` to the person's own note and returns its new state. */
  update(subject: string, noteId: string, changes: NoteChanges): Promise<Note | undefined>;
  /** Marks the person's own note published and returns its new state. */
  publish(subject: string, noteId: string): Promise<Note | undefined>;
  /** Deletes the person's own note; `false` when they own none with this id. */
  remove(subject: string, noteId: string): Promise<boolean>;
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

/** The {@linkcode NoteStore} over `db`'s `notes` table. */
export function noteStore(db: Database): NoteStore {
  const owned = (subject: string, noteId: string) =>
    and(eq(notes.id, noteId), eq(notes.subject, subject));
  return {
    async forSubject(subject) {
      const rows = await db
        .select()
        .from(notes)
        .where(eq(notes.subject, subject))
        .orderBy(asc(notes.createdAt), asc(notes.id));
      return rows.map(toNote);
    },
    async add(subject, fields) {
      const [row] = await db
        .insert(notes)
        .values({ id: randomUUID(), subject, title: fields.title, body: fields.body })
        .returning();
      if (!row) throw new Error("The note insert returned no row.");
      return toNote(row);
    },
    async find(subject, noteId) {
      const [row] = await db.select().from(notes).where(owned(subject, noteId));
      return row ? toNote(row) : undefined;
    },
    async update(subject, noteId, changes) {
      const [row] = await db.update(notes).set(changes).where(owned(subject, noteId)).returning();
      return row ? toNote(row) : undefined;
    },
    async publish(subject, noteId) {
      const [row] = await db
        .update(notes)
        .set({ published: true })
        .where(owned(subject, noteId))
        .returning();
      return row ? toNote(row) : undefined;
    },
    async remove(subject, noteId) {
      const rows = await db.delete(notes).where(owned(subject, noteId)).returning({ id: notes.id });
      return rows.length > 0;
    },
  };
}
