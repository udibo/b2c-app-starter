import { randomUUID } from "node:crypto";

import { afterAll, describe, expect, inject, it } from "vitest";

import { connect } from "../db/client.ts";
import { notificationEmailStore } from "./notification-email.ts";

const db = connect(inject("templateDatabaseUrl"));
const emails = notificationEmailStore(db);

afterAll(async () => {
  await db.$client.end();
});

describe("notificationEmailStore", () => {
  it("reads null for a person who set none, and the latest address once set", async () => {
    const subject = randomUUID();
    expect(await emails.read(subject)).toBeNull();
    await emails.write(subject, "first@example.com");
    await emails.write(subject, "second@example.com");
    expect(await emails.read(subject)).toBe("second@example.com");
  });

  it("keeps each person's address to themselves", async () => {
    const ada = randomUUID();
    const ben = randomUUID();
    await emails.write(ada, "ada@example.com");
    expect(await emails.read(ben)).toBeNull();
  });
});
