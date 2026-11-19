import { randomBytes, randomUUID } from "node:crypto";

import { afterAll, describe, expect, inject, it, vi } from "vitest";

import { createApi, EMAIL_LIMIT, isEmailAddress, noteFields } from "./api.ts";
import { readConfig } from "./config.ts";
import { noteStore, type NoteStore } from "./data/notes.ts";
import { notificationEmailStore } from "./data/notification-email.ts";
import { connect } from "./db/client.ts";
import { createAuth, MFA_ACR } from "./oauth2.ts";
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
    for (const email of [
      "",
      "ada",
      "ada@example",
      "ada @example.com",
      "@example.com",
      " ada@example.com",
      "ada@example.com ",
    ]) {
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

function signedInApi({
  verified = true,
  claims = {},
  upstream,
}: {
  verified?: boolean;
  claims?: Record<string, unknown>;
  upstream?: (request: Request) => Response | Promise<Response>;
} = {}) {
  const subject = randomUUID();
  const config = readConfig({
    APP_ORIGIN: "http://localhost:8008",
    UDIBO_ISSUER: "http://tenant.localhost:1",
    UDIBO_CLIENT_ID: "client",
    UDIBO_CLIENT_SECRET: "secret",
    DATABASE_URL: "postgres://unused",
    SESSION_SECRET: randomBytes(32).toString("base64url"),
  });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    switch (new URL(request.url).pathname) {
      case "/api/oauth2/introspect":
        return Response.json({
          active: true,
          token_type: "Bearer",
          client_id: "client",
          sub: subject,
          username: "ada",
          permissions: ["notes:publish"],
          acr: MFA_ACR,
          auth_time: Math.floor(Date.now() / 1000),
          ...claims,
        });
      case "/api/oauth2/userinfo":
        if (request.headers.get("authorization") !== "Bearer person-token")
          return new Response(null, { status: 401 });
        return Response.json({
          sub: subject,
          name: "Ada",
          email: "ada@example.com",
          email_verified: verified,
        });
      default:
        if (upstream) return upstream(request);
        throw new Error(`Unexpected tenant call: ${request.method} ${request.url}`);
    }
  });
  const links = accountLinks(config.issuer, config.appOrigin);
  const api = createApi({
    auth: createAuth(config, db),
    tenant: createTenantApi(config.issuer),
    notes: noteStore(db),
    notificationEmails: notificationEmailStore(db),
    links,
  });
  const request = (method: string, path: string, body?: unknown) =>
    api.request(path, {
      method,
      headers: { authorization: "Bearer person-token", "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { api, subject, request, links };
}

describe("the person's notes API", () => {
  it("reads the verified person's profile, creates, edits, publishes and removes an owned note", async () => {
    const { subject, request } = signedInApi();
    const me = await request("GET", "/me");
    expect(await me.json()).toEqual({
      subject,
      username: "ada",
      name: "Ada",
      email: "ada@example.com",
      emailVerified: true,
      permissions: ["notes:publish"],
    });
    const created = await request("POST", "/notes", { title: " First " });
    expect(created.status).toBe(201);
    const result: { note: { id: string } } = await created.json();
    const note = { id: result.note.id, subject, title: "First", body: "", published: false };
    expect(result).toEqual({ note });
    expect(await (await request("GET", "/notes")).json()).toEqual({ notes: [note] });
    const path = `/notes/${note.id}`;
    expect(await (await request("GET", path)).json()).toEqual({ note });
    const edited = { ...note, body: "Second draft" };
    expect(await (await request("PATCH", path, { body: edited.body })).json()).toEqual({
      note: edited,
    });
    expect(await (await request("POST", path + "/publish")).json()).toEqual({
      note: { ...edited, published: true },
      decidedBy: "permissions claim",
    });
    const separate = await request("POST", "/notes", { title: "Second", body: "With a body" });
    const second: { note: { id: string; body: string } } = await separate.json();
    expect(second.note.body).toBe("With a body");
    expect((await request("DELETE", `/notes/${second.note.id}`)).status).toBe(204);
    const removed = await request("DELETE", path);
    expect(removed.status).toBe(204);
    expect(await removed.text()).toBe("");
    for (const [method, target, body] of [
      ["GET", path],
      ["PATCH", path, { title: "Missing" }],
      ["DELETE", path],
      ["POST", path + "/publish"],
    ] as const) {
      const missing = await request(method, target, body);
      expect(missing.status).toBe(404);
      expect(await missing.json()).toEqual({ error: "not_found", detail: "No such note." });
    }
  });

  it("returns the same verification instruction before each unverified write", async () => {
    const { request, links } = signedInApi({ verified: false });
    for (const [method, target] of [
      ["POST", "/notes"],
      ["PATCH", "/notes/n1"],
      ["DELETE", "/notes/n1"],
    ] as const) {
      const response = await request(method, target, { title: "First" });
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        error: "forbidden",
        code: "email_unverified",
        detail:
          "Verify your email address before writing anything. Your tenant sent a verification link when the account was created, and can send another one.",
        verifyUrl: links.verifyEmail,
      });
    }
  });

  it("returns field validation details and requires the publish permission on an existing note", async () => {
    const { subject, request } = signedInApi({ claims: { permissions: [] } });
    const own = await noteStore(db).add(subject, { title: "My note", body: "" });
    try {
      for (const [method, target, body, detail] of [
        ["POST", "/notes", {}, "A note needs a title."],
        ["PATCH", `/notes/${own.id}`, { body: 1 }, "A note's body is text."],
      ] as const) {
        const response = await request(method, target, body);
        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ error: "invalid_request", detail });
      }
      const missing = await request("POST", `/notes/${randomUUID()}/publish`);
      expect(missing.status).toBe(404);
      const response = await request("POST", `/notes/${own.id}/publish`);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        error: "forbidden",
        code: "publish_forbidden",
        detail: "You do not have permission to publish this note.",
        decidedBy: "permissions claim",
      });
    } finally {
      await noteStore(db).remove(subject, own.id);
    }
  });

  it("directs a person back to sign in once their last second factor is too old", async () => {
    const { request } = signedInApi({ claims: { auth_time: Math.floor(Date.now() / 1000) - 600 } });
    const response = await request("GET", "/notification-email");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "reauthentication_required",
      detail:
        "Sign in with two factors within the last five minutes to change your notification email.",
      reauthenticateUrl: "/auth/reauthenticate",
    });
  });

  it("reads and replaces the current person's notification address after recent MFA", async () => {
    const { request } = signedInApi();
    expect(await (await request("GET", "/notification-email")).json()).toEqual({ email: null });
    for (const body of [null, "text", {}, { email: 123 }, { email: "missing-domain" }]) {
      const response = await request("PUT", "/notification-email", body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: "invalid_request",
        detail: "Enter a valid email address.",
      });
    }
    const email = "notes@example.com";
    expect(
      await (await request("PUT", "/notification-email", { email: " " + email + " " })).json(),
    ).toEqual({ email });
    expect(await (await request("GET", "/notification-email")).json()).toEqual({ email });
  });
});

describe("the person's account API", () => {
  it("relays the person's credential, account data, sessions and linked accounts", async () => {
    const account = { userMetadata: { theme: "dark" } };
    const sessions = [{ id: "session", current: true }];
    const linked = { hasPassword: true, identities: [{ id: "github", provider: "github" }] };
    const writes: unknown[] = [];
    const { request } = signedInApi({
      upstream: async (call) => {
        expect(call.headers.get("authorization")).toBe("Bearer person-token");
        const target = call.method + " " + new URL(call.url).pathname;
        switch (target) {
          case "GET /api/account":
            return Response.json(account);
          case "PATCH /api/account":
            writes.push(await call.json());
            return Response.json(account);
          case "GET /api/account/sessions":
            return Response.json({ sessions });
          case "GET /api/account/linked-accounts":
            return Response.json(linked);
          case "POST /api/account/sessions/revoke-others":
            return Response.json({ revoked: 3 });
          case "DELETE /api/account/sessions/old":
          case "DELETE /api/account/linked-accounts/old":
            return new Response(null, { status: 204 });
          default:
            throw new Error(target);
        }
      },
    });
    expect(await (await request("GET", "/account")).json()).toEqual(account);
    expect(await (await request("PATCH", "/account", account)).json()).toEqual(account);
    expect(writes).toEqual([account]);
    expect(await (await request("GET", "/account/sessions")).json()).toEqual({ sessions });
    expect(await (await request("GET", "/account/linked-accounts")).json()).toEqual(linked);
    expect(await (await request("POST", "/account/sessions/revoke-others")).json()).toEqual({
      revoked: 3,
    });
    for (const route of ["/account/sessions/old", "/account/linked-accounts/old"]) {
      const response = await request("DELETE", route);
      expect(response.status).toBe(204);
      expect(await response.text()).toBe("");
    }
  });

  it("forwards a person's authenticated form-carried token to the tenant", async () => {
    const { api } = signedInApi({
      upstream: (call) => {
        expect(call.headers.get("authorization")).toBe("Bearer form-credential");
        return Response.json({ revoked: 0 });
      },
    });
    const response = await api.request("/account/sessions/revoke-others", {
      method: "POST",
      body: new URLSearchParams({ access_token: "form-credential" }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ revoked: 0 });
  });

  it("describes malformed metadata and passes through the tenant's refusal on account changes", async () => {
    const { request } = signedInApi({
      upstream: () =>
        Response.json(
          { reason: "example_refusal", detail: "Tenant refused this change." },
          { status: 409 },
        ),
    });
    for (const body of [
      null,
      7,
      {},
      { userMetadata: null },
      { userMetadata: [] },
      { userMetadata: "text" },
    ]) {
      const response = await request("PATCH", "/account", body);
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({
        error: "invalid_request",
        detail:
          "userMetadata must be an object. Only the keys it names change; a key set to null is removed.",
      });
    }
    for (const [method, path, body] of [
      ["PATCH", "/account", { userMetadata: {} }],
      ["POST", "/account/sessions/revoke-others"],
      ["DELETE", "/account/sessions/other"],
      ["DELETE", "/account/linked-accounts/other"],
    ] as const) {
      const response = await request(method, path, body);
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        error: "refused_by_tenant",
        reason: "example_refusal",
        detail: "Tenant refused this change.",
      });
    }
  });
});
