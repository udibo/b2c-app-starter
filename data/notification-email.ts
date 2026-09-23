/** Unverified application contact preferences, unrelated to identity sign-in or recovery. @module */

import { eq } from "drizzle-orm";

import { db } from "@/db/mod.ts";
import { notificationEmails } from "@/db/schema.ts";

/** Read only this subject's app-owned notification address. */
export async function notificationEmailFor(
  subject: string,
): Promise<string | null> {
  const [row] = await db.select().from(notificationEmails).where(
    eq(notificationEmails.subject, subject),
  );
  return row?.email ?? null;
}

/** Call only after authorizing the current credential for this sensitive change. */
export async function setNotificationEmail(
  subject: string,
  email: string,
): Promise<void> {
  await db.insert(notificationEmails).values({ subject, email })
    .onConflictDoUpdate({
      target: notificationEmails.subject,
      set: { email, updatedAt: new Date() },
    });
}
