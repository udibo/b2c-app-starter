/**
 * This app's own tables: the half your identity tenant knows nothing about.
 * Replace `notes` and `notification_emails` with yours, and keep the shape
 * that matters: a row belongs to a subject, the `sub` claim, which is the
 * person's user id in your tenant, because every read and write filters by it.
 *
 * @module
 */

import { boolean, index, snakeCase, text, timestamp } from "drizzle-orm/pg-core";

/**
 * One note, owned by exactly one person. The id is text rather than a uuid
 * column, so any id from a URL is a valid lookup: an unknown note answers 404,
 * never a database error.
 */
export const notes = snakeCase.table(
  "notes",
  {
    id: text().primaryKey(),
    subject: text().notNull(),
    title: text().notNull(),
    body: text().notNull().default(""),
    published: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index().on(table.subject, table.createdAt)],
);

/**
 * The address this app writes to about a person: its own contact preference,
 * separate from the email the person signs in and recovers their account with.
 */
export const notificationEmails = snakeCase.table("notification_emails", {
  subject: text().primaryKey(),
  email: text().notNull(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/**
 * One signed-in browser session (`server/session-store.ts`). The id is the
 * SHA-256 of the cookie value and `data` is sealed with AES-256-GCM, so a copy
 * of the table yields neither a working cookie nor a token. `expiresAt` is in
 * the clear because reads filter on it.
 */
export const sessions = snakeCase.table(
  "sessions",
  {
    id: text().primaryKey(),
    data: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [index().on(table.expiresAt)],
);
