/**
 * The address this app sends a person updates to: its own, unverified contact
 * preference, unrelated to the email they sign in and recover their account
 * with. Changing it is sensitive, so the API reads and writes it only for a
 * credential with a fresh second factor.
 *
 * @module
 */

import { eq } from "drizzle-orm";

import type { Database } from "../db/client.ts";
import { notificationEmails } from "../db/schema.ts";

/** The notification-email queries the API runs, each for one subject. */
export interface NotificationEmailStore {
  /** The person's address, or `null` when they set none. */
  read(subject: string): Promise<string | null>;
  /** Sets the person's address. Call it only after authorizing the change. */
  write(subject: string, email: string): Promise<void>;
}

/** The {@linkcode NotificationEmailStore} over `db`'s `notification_emails` table. */
export function notificationEmailStore(db: Database): NotificationEmailStore {
  return {
    async read(subject) {
      const [row] = await db
        .select()
        .from(notificationEmails)
        .where(eq(notificationEmails.subject, subject));
      return row?.email ?? null;
    },
    async write(subject, email) {
      await db
        .insert(notificationEmails)
        .values({ subject, email })
        .onConflictDoUpdate({
          target: notificationEmails.subject,
          set: { email, updatedAt: new Date() },
        });
    },
  };
}
