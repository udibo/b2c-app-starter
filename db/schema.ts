/**
 * This app's own tables — the half Udibo knows nothing about. Replace them with
 * yours; keep the one shape that matters, which is that a row belongs to a
 * **subject** — the `sub` claim, the person's user id in your tenant — because
 * every read filters by it.
 *
 * @module
 */

import { boolean, index, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * One note, owned by exactly one person. The id is text rather than a UUID
 * column so an id from a URL is always a valid lookup: a malformed UUID would
 * make Postgres raise, and an unknown note must answer 404, not 500.
 */
export const notes = pgTable("notes", {
  id: text().primaryKey(),
  subject: text().notNull(),
  title: text().notNull(),
  published: boolean().notNull().default(false),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, (table) => [index().on(table.subject, table.createdAt)]);

/**
 * The address this app writes to about a person — its own contact preference,
 * separate from the email the person signs in and recovers their account with.
 */
export const notificationEmails = pgTable("notification_emails", {
  subject: text().primaryKey(),
  email: text().notNull(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});
