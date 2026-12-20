import { randomBytes } from "node:crypto";

import { Hono } from "hono";
import { afterAll, assert, describe, expect, inject, it, vi } from "vitest";

import type * as OAuth2Client from "@udibo/oauth2/client";
import { DirectClient } from "@udibo/oauth2/client";
import { HonoBff } from "@udibo/oauth2/hono/bff";
import { IntrospectionTokenReader } from "@udibo/oauth2/server/resource";

import { readConfig } from "./config.ts";
import { connect } from "./db/client.ts";
import {
  createAuth,
  FRESH_MFA_SECONDS,
  hasFreshMfa,
  MFA_ACR,
  PHISHING_RESISTANT_ACR,
} from "./oauth2.ts";

const NOW = 1_800_000_000_000;
const now = NOW / 1000;
const person = (evidence: { authTime?: number; acr?: string }) => ({
  id: "u1",
  permissions: [],
  ...evidence,
});

describe("hasFreshMfa", () => {
  it("accepts a second factor achieved from zero to five minutes ago", () => {
    expect(hasFreshMfa(person({ authTime: now, acr: MFA_ACR }), NOW)).toBe(true);
    expect(hasFreshMfa(person({ authTime: now - FRESH_MFA_SECONDS, acr: MFA_ACR }), NOW)).toBe(
      true,
    );
  });

  it("accepts a fresh two-step sign-in that used a passkey", () => {
    expect(hasFreshMfa(person({ authTime: now, acr: PHISHING_RESISTANT_ACR }), NOW)).toBe(true);
    expect(hasFreshMfa(person({ authTime: now - 301, acr: PHISHING_RESISTANT_ACR }), NOW)).toBe(
      false,
    );
  });

  it.each([
    ["no evidence at all", {}],
    ["a password-only sign-in", { authTime: now, acr: "urn:udibo:acr:pwd" }],
    ["a time with no context", { authTime: now }],
    ["a context with no time", { acr: MFA_ACR }],
    ["a second factor older than five minutes", { authTime: now - 301, acr: MFA_ACR }],
    ["a time in the future", { authTime: now + 60, acr: MFA_ACR }],
    ["a fractional time", { authTime: now - 0.5, acr: MFA_ACR }],
    ["a negative time", { authTime: -1, acr: MFA_ACR }],
  ])("refuses %s", (_, evidence) => {
    expect(hasFreshMfa(person(evidence), NOW)).toBe(false);
  });
});

vi.mock("@udibo/oauth2/hono/bff", { spy: true });
vi.mock("@udibo/oauth2/client", { spy: true });
vi.mock("@udibo/oauth2/server/resource", { spy: true });

const { Secret } = await vi.importActual<typeof OAuth2Client>("@udibo/oauth2/client");

const db = connect(inject("templateDatabaseUrl"));
afterAll(async () => {
  await db.$client.end();
});

it("binds the login and reauthentication flows to the app callback and intended scopes", () => {
  configure();
  expect(vi.mocked(DirectClient).mock.lastCall?.[0]).toMatchObject({
    redirectUri: "https://app.example/auth/callback",
  });
  const [regular, reauthenticate] = vi.mocked(HonoBff).mock.calls.slice(-2);
  expect(regular?.[0]).toMatchObject({
    scope: "openid profile email",
    forwardedParams: ["prompt"],
    rpInitiatedLogout: true,
  });
  expect(reauthenticate?.[0]).toMatchObject({
    scope: "openid profile email",
    extraParams: { max_age: "300", acr_values: "urn:udibo:acr:mfa" },
  });
  expect(hasFreshMfa(person({ authTime: now, acr: "urn:udibo:acr:phr" }), NOW)).toBe(true);
});

function configure() {
  const config = readConfig({
    APP_ORIGIN: "https://app.example",
    UDIBO_ISSUER: "https://tenant.example",
    UDIBO_CLIENT_ID: "starter",
    UDIBO_CLIENT_SECRET: "test",
    DATABASE_URL: "postgres://unused",
    SESSION_SECRET: randomBytes(32).toString("base64url"),
  });
  return createAuth(config, db);
}

it("projects client and user claims from the tenant's introspection response", async () => {
  configure();
  const options = vi.mocked(IntrospectionTokenReader).mock.lastCall?.[0];
  assert(options?.getUser);
  expect(await options.getClient({ active: true, client_id: "client" })).toEqual({ id: "client" });
  expect(await options.getClient({ active: true })).toEqual({ id: "" });
  expect(await options.getUser({ active: true })).toBeUndefined();
  expect(
    await options.getUser({
      active: true,
      sub: "user",
      username: "Ada",
      auth_time: 100,
      acr: "mfa",
      permissions: ["read", 7, "write"],
    }),
  ).toEqual({
    id: "user",
    username: "Ada",
    authTime: 100,
    acr: "mfa",
    permissions: ["read", "write"],
  });
  expect(await options.getUser({ active: true, sub: "user" })).toEqual({
    id: "user",
    username: undefined,
    authTime: undefined,
    acr: undefined,
    permissions: [],
  });
});

it("drops incorrectly typed optional profile fields in a successful tenant response", async () => {
  const { resourceServer } = configure();
  vi.stubGlobal("fetch", async () =>
    Response.json({
      active: true,
      token_type: "Bearer",
      client_id: "starter",
      sub: "u1",
      username: 42,
      acr: [],
      auth_time: "unavailable",
    }),
  );
  const app = new Hono();
  app.use(resourceServer.protect());
  app.get("/profile", (c) => c.json(resourceServer.getContext(c).user ?? null));
  const response = await app.request("/profile", { headers: { authorization: "Bearer example" } });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ id: "u1", permissions: [] });
});

it("uses the tenant user for the session and falls back to their username when no profile name is present", async () => {
  configure();
  const regular = vi.mocked(HonoBff).mock.calls.at(-2)?.[0];
  assert(regular?.resolveUser);
  const tokens = { accessToken: new Secret("session-access"), tokenType: "Bearer" } as const;
  const expected = { sub: "u1", username: "ada", permissions: ["read"] };
  const answer = (fields: Record<string, unknown>) =>
    vi.stubGlobal("fetch", async () => Response.json(fields));
  answer({
    active: true,
    token_type: "Bearer",
    client_id: "starter",
    sub: "u1",
    username: "ada",
    permissions: ["read"],
  });
  expect(await regular.resolveUser(tokens, { sub: "u1", name: "Ada Lovelace" })).toEqual({
    ...expected,
    name: "Ada Lovelace",
  });
  expect(await regular.resolveUser(tokens, null)).toEqual({ ...expected, name: "ada" });
  answer({ active: true, token_type: "Bearer", client_id: "starter" });
  expect(await regular.resolveUser(tokens, null)).toBeNull();
  answer({ active: false });
  expect(await regular.resolveUser(tokens, null)).toBeNull();
});
