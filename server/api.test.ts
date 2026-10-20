import { randomBytes } from "node:crypto";

import { afterAll, describe, expect, inject, it, vi } from "vitest";

import { createApi, EMAIL_LIMIT, isEmailAddress, noteFields } from "./api.ts";
import { readConfig } from "./config.ts";
import type { NoteStore } from "./data/notes.ts";
import { connect } from "./db/client.ts";
import { createAuth } from "./oauth2.ts";
import { accountLinks, createTenantApi } from "./tenant-api.ts";

const db = connect(inject("templateDatabaseUrl"));

afterAll(async () => {
  await db.$client.end();
});

describe("noteFields", () => {
  it("trims a new note's title and defaults nothing else", () => {
    expect(noteFields({ title: "  Idea  " }, { titleRequired: true })).toEqual({ title: "Idea" });
    expect(noteFields({ title: "Idea", body: "Text" }, { titleRequired: true })).toEqual({
      title: "Idea",
      body: "Text",
    });
  });

  it("refuses a new note without a visible title", () => {
    for (const raw of [{ title: "   " }, { body: "No title" }, { title: 7 }]) {
      expect(noteFields(raw, { titleRequired: true })).toBe("A note needs a title.");
    }
  });

  it("keeps an edit to the fields it names, and never the owner or the published state", () => {
    expect(noteFields({ body: "New" }, { titleRequired: false })).toEqual({ body: "New" });
    expect(
      noteFields(
        { title: "Mine", subject: "someone-else", published: true },
        { titleRequired: false },
      ),
    ).toEqual({ title: "Mine" });
  });

  it("refuses an edit with a blank title, a body that is not text, or nothing to change", () => {
    expect(noteFields({ title: " " }, { titleRequired: false })).toBe("A note needs a title.");
    expect(noteFields({ body: ["text"] }, { titleRequired: false })).toBe("A note's body is text.");
    expect(noteFields({}, { titleRequired: false })).toBe("Name a title or a body to change.");
    expect(noteFields({ published: true }, { titleRequired: false })).toBe(
      "Name a title or a body to change.",
    );
  });

  it("refuses a body that is not a JSON object", () => {
    for (const raw of [null, "title", ["title"]]) {
      expect(noteFields(raw, { titleRequired: false })).toBe("Send the note as a JSON object.");
    }
  });
});

describe("isEmailAddress", () => {
  it("accepts an address up to the length limit and refuses anything else", () => {
    expect(isEmailAddress("ada@example.com")).toBe(true);
    const local = "a".repeat(EMAIL_LIMIT - "@example.com".length);
    expect(isEmailAddress(`${local}@example.com`)).toBe(true);
    expect(isEmailAddress(`a${local}@example.com`)).toBe(false);
    for (const email of ["", "ada", "ada@example", "ada @example.com", "@example.com"]) {
      expect(isEmailAddress(email), email).toBe(false);
    }
  });
});

describe("createApi", () => {
  it("answers a publish that loses a race with its note's delete as for a note that does not exist", async () => {
    const config = readConfig({
      APP_ORIGIN: "http://localhost:8008",
      UDIBO_ISSUER: "http://tenant.localhost:1",
      UDIBO_CLIENT_ID: "client",
      UDIBO_CLIENT_SECRET: "secret",
      DATABASE_URL: "postgres://unused",
      SESSION_SECRET: randomBytes(32).toString("base64url"),
    });
    vi.stubGlobal("fetch", async () =>
      Response.json({
        active: true,
        token_type: "Bearer",
        client_id: "client",
        sub: "u1",
        permissions: ["notes:publish"],
      }),
    );
    const note = { id: "n1", subject: "u1", title: "Gone", body: "", published: false };
    const notes = {
      find: () => Promise.resolve(note),
      publish: () => Promise.resolve(undefined),
    } as unknown as NoteStore;
    const api = createApi({
      auth: createAuth(config, db),
      tenant: createTenantApi(config.issuer),
      notes,
      notificationEmails: { read: () => Promise.resolve(null), write: () => Promise.resolve() },
      links: accountLinks(config.issuer, config.appOrigin),
    });
    const response = await api.request("/notes/n1/publish", {
      method: "POST",
      headers: { authorization: "Bearer opaque" },
    });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found", detail: "No such note." });
  });
});
