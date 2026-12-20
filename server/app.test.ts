import { randomBytes } from "node:crypto";
import { IncomingMessage } from "node:http";
import { Socket } from "node:net";

import { Hono } from "hono";
import { afterAll, describe, expect, inject, it, vi } from "vitest";

import { REALM } from "../app/brand.ts";
import { requestContext } from "../app/context.ts";
import { createServerApp, isSameOriginRequest, MAX_BODY_BYTES, pageSessionOf } from "./app.ts";
import type { ServerLog } from "./app.ts";
import { readConfig } from "./config.ts";
import { connect } from "./db/client.ts";
import { createLoadContext } from "./load-context.ts";
import { FRESH_MFA_SECONDS } from "./oauth2.ts";

const ORIGIN = "http://localhost:8008";
const ISSUER = "http://tenant.localhost:1";
const db = connect(inject("templateDatabaseUrl"));

const logged: { requests: string[]; errors: unknown[] } = { requests: [], errors: [] };
const LOG: ServerLog = {
  request: (line) => logged.requests.push(line),
  error: (error) => logged.errors.push(error),
};

function config(overrides: Record<string, string | undefined> = {}) {
  return readConfig({
    APP_ORIGIN: ORIGIN,
    UDIBO_ISSUER: ISSUER,
    UDIBO_CLIENT_ID: "client",
    UDIBO_CLIENT_SECRET: "secret",
    DATABASE_URL: "postgres://unused",
    SESSION_SECRET: randomBytes(32).toString("base64url"),
    ...overrides,
  });
}

function server(overrides: Record<string, string | undefined> = {}) {
  return createServerApp(config(overrides), db, LOG);
}

function introspecting(
  claims: Record<string, unknown>,
  otherwise: (url: string) => Response | Promise<Response>,
) {
  return async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith("/api/oauth2/introspect")) {
      return Response.json({ active: true, token_type: "Bearer", client_id: "client", ...claims });
    }
    return await otherwise(url);
  };
}

const idTokenKeys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
  "sign",
  "verify",
]);
const idTokenJwk = {
  ...(await crypto.subtle.exportKey("jwk", idTokenKeys.publicKey)),
  kid: "id-token",
  alg: "ES256",
  use: "sig",
};

afterAll(async () => {
  await db.$client.end();
});

describe("createServerApp", () => {
  it("writes the default request log to stdout and error stacks to stderr", async () => {
    const { app } = createServerApp(config(), db);
    const error = new Error("Example handler failed");
    app.get("/example-failure", () => {
      throw error;
    });
    using stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    using stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    expect((await app.request("/example-failure")).status).toBe(500);
    expect(stdout.mock.calls.map(([line]) => String(line)).join("")).toMatch(
      /GET .*example-failure[^\n]*\n/,
    );
    expect(stderr).toHaveBeenCalledWith(`${error.stack}\n`);
    error.stack = undefined;
    await app.request("/example-failure");
    expect(stderr).toHaveBeenCalledWith("Example handler failed\n");
  });

  it("installs unread-body handling on Node requests that get an early response", async () => {
    const { app } = server();
    const incoming = new IncomingMessage(new Socket());
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Uint8Array.of(1));
        controller.close();
      },
    });
    const request = new Request(`${ORIGIN}/notes`, {
      method: "POST",
      body,
      duplex: "half",
    } as RequestInit);
    const response = await app.fetch(request, { incoming });
    expect(response.status).toBe(403);
    expect(response.headers.get("connection")).toBe("close");
  });

  it("logs every request without its query values, which carry codes and state", async () => {
    logged.requests.length = 0;
    const secret = "authorization-code-value";
    await server().app.request(`${ORIGIN}/auth/callback?code=${secret}&state=abc`);
    expect(logged.requests.join("\n")).toContain("/auth/callback");
    expect(logged.requests.join("\n")).not.toContain(secret);
  });

  it("answers an unexpected failure with a bare 500, logging the error and showing none of it", async () => {
    logged.errors.length = 0;
    vi.stubGlobal(
      "fetch",
      introspecting({ sub: "u1", permissions: [] }, () => {
        throw new TypeError("connect ECONNREFUSED 10.0.0.7:5432 password=hunter2");
      }),
    );
    const response = await server().app.request(`${ORIGIN}/api/me`, {
      headers: { authorization: "Bearer opaque" },
    });
    const body = await response.text();
    expect(response.status).toBe(500);
    expect(JSON.parse(body)).toEqual({
      error: "server_error",
      detail: "The server could not complete the request.",
    });
    expect(body).not.toContain("hunter2");
    expect(String(logged.errors[0])).toContain("ECONNREFUSED");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
  });

  it("answers 502 when the tenant refuses a read for a reason the person cannot fix", async () => {
    vi.stubGlobal(
      "fetch",
      introspecting({ sub: "u1", permissions: [] }, () => new Response("no", { status: 403 })),
    );
    const response = await server().app.request(`${ORIGIN}/api/me`, {
      headers: { authorization: "Bearer opaque" },
    });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: "bad_gateway",
      detail: "GET /api/oauth2/userinfo answered 403",
    });
  });

  it("forbids framing on every answer, pages included, so no other site can overlay a confirmation", async () => {
    const outer = new Hono();
    outer.route("/", server().app);
    outer.get("*", (c) => c.html("<h1>Delete this note?</h1>"));
    const answers = [
      await outer.request(`${ORIGIN}/notes/n1?confirm=delete`),
      await outer.request(`${ORIGIN}/api/notes`),
      await outer.request(`${ORIGIN}/healthz`),
      await outer.request(`${ORIGIN}/notes`, {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
      }),
    ];
    expect(answers.map((answer) => answer.status)).toEqual([200, 401, 200, 403]);
    for (const answer of answers) {
      expect(answer.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
      expect(answer.headers.get("x-frame-options")).toBe("DENY");
    }
  });

  it("answers the health check without the tenant or the database, whatever the host", async () => {
    expect(await (await server().app.request("/healthz")).text()).toBe("ok");
    expect(await (await server().app.request("http://evil.example/healthz")).text()).toBe("ok");
  });

  it("refuses a form post to a page from another site before any action runs", async () => {
    const { app } = server();
    app.post("/notes", (c) => c.text("action ran"));
    for (const headers of [
      { origin: "https://evil.example" },
      { "sec-fetch-site": "cross-site" },
      { "sec-fetch-site": "same-site" },
      {},
    ] as Record<string, string>[]) {
      const response = await app.request(`${ORIGIN}/notes`, { method: "POST", headers });
      expect(response.status).toBe(403);
      expect(await response.text()).toBe("This form was sent from another site and was refused.");
    }
    const sameSite = await app.request(`${ORIGIN}/notes`, {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(await sameSite.text()).toBe("action ran");
  });

  it("guards a page whose path only begins like /api or /auth, as it guards every other page", async () => {
    const { app } = server();
    const lookalikes = ["/apiary", "/authors/new"];
    for (const path of lookalikes) app.post(path, (c) => c.text("action ran"));
    for (const path of lookalikes) {
      const response = await app.request(`${ORIGIN}${path}`, {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
      });
      expect([path, response.status]).toEqual([path, 403]);
    }
  });

  it("runs the page origin check only for form routes, including nested documentation pages", async () => {
    const { app } = server();
    const checked: string[] = [];
    for (const path of ["/api", "/auth", "/docs/api/reference", "/settings"]) {
      const request = new Request(new URL(path, ORIGIN), {
        method: "POST",
        headers: { origin: ORIGIN },
      });
      using header = vi.spyOn(request.headers, "get");
      await app.fetch(request);
      if (header.mock.calls.some(([name]) => name.toLowerCase() === "sec-fetch-site"))
        checked.push(path);
    }
    expect(checked).toEqual(["/docs/api/reference", "/settings"]);
  });

  it("refuses a body over the limit before any action or API route reads it", async () => {
    const { app } = server();
    let ran = false;
    app.post("/notes", (c) => {
      ran = true;
      return c.text("action ran");
    });
    expect(MAX_BODY_BYTES).toBe(65_536);
    const oversized = "x".repeat(MAX_BODY_BYTES + 1);
    for (const path of ["/notes", "/api/notes"]) {
      const response = await app.request(`${ORIGIN}${path}`, {
        method: "POST",
        headers: { "sec-fetch-site": "same-origin", "content-type": "text/plain" },
        body: oversized,
      });
      expect(response.status, path).toBe(413);
      expect(await response.json()).toEqual({ error: "payload_too_large" });
    }
    expect(ran).toBe(false);
    const within = await app.request(`${ORIGIN}/notes`, {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin", "content-type": "text/plain" },
      body: "x".repeat(MAX_BODY_BYTES),
    });
    expect(await within.text()).toBe("action ran");
  });

  it("sends a sign-in that came back with an error to the landing page, saying so", async () => {
    const response = await server().app.request(
      `${ORIGIN}/auth/callback?error=access_denied&state=unknown`,
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/?sign-in=failed");
  });

  it("refuses every API route without a credential, naming the product's realm", async () => {
    const { app } = server();
    for (const [method, path] of [
      ["GET", "/api/me"],
      ["GET", "/api/notes"],
      ["POST", "/api/notes"],
      ["PATCH", "/api/notes/n1"],
      ["DELETE", "/api/notes/n1"],
      ["POST", "/api/notes/n1/publish"],
      ["GET", "/api/notification-email"],
      ["PUT", "/api/notification-email"],
      ["GET", "/api/account"],
      ["GET", "/api/account/sessions"],
      ["DELETE", "/api/account/linked-accounts/x"],
    ] as const) {
      const response = await app.request(`${ORIGIN}${path}`, { method });
      expect(response.status, `${method} ${path}`).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain(`Bearer realm="${REALM}"`);
    }
  });

  it("refuses a credential with no person behind it on every route", async () => {
    vi.stubGlobal(
      "fetch",
      introspecting({ permissions: ["notes:publish"] }, () => new Response(null, { status: 500 })),
    );
    for (const path of ["/api/me", "/api/notes", "/api/account"]) {
      const response = await server().app.request(`${ORIGIN}${path}`, {
        headers: { authorization: "Bearer machine" },
      });
      expect(response.status, path).toBe(403);
      expect(await response.json()).toEqual({
        error: "forbidden",
        detail: "This app acts for a signed-in person, and a machine credential has no self.",
      });
    }
  });

  it("names the session cookie __Host- behind https, so a browser keeps it Secure and host-only", () => {
    expect(server({ APP_ORIGIN: "https://app.example" }).auth.bff.cookieName).toMatch(/^__Host-/);
    expect(server().auth.bff.cookieName).not.toMatch(/^__Host-/);
  });

  it("knows its own session cookie by name, live or not", () => {
    const { carriesSession, auth } = server();
    expect(carriesSession(`a=1; ${auth.bff.cookieName}=x`)).toBe(true);
    expect(carriesSession("a=1")).toBe(false);
    expect(carriesSession(null)).toBe(false);
  });

  it("links the hosted account pages with a way back to this app", () => {
    const back = (path: string): string => encodeURIComponent(`${ORIGIN}${path}`);
    expect(server().links).toEqual({
      security: `${ISSUER}/security?return_to=${back("/settings/security")}`,
      connectedApps: `${ISSUER}/connected-apps?return_to=${back("/settings/security")}`,
      verifyEmail: `${ISSUER}/profile?return_to=${back("/")}`,
    });
  });
});

describe("the sign-in callback", () => {
  const nowSeconds = (): number => Math.floor(Date.now() / 1000);

  function segment(value: unknown): string {
    return Buffer.from(JSON.stringify(value)).toString("base64url");
  }

  async function signedIdToken(claims: Record<string, unknown>): Promise<string> {
    const input = `${segment({ alg: "ES256", kid: idTokenJwk.kid, typ: "JWT" })}.${segment(claims)}`;
    const signature = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      idTokenKeys.privateKey,
      new TextEncoder().encode(input),
    );
    return `${input}.${Buffer.from(signature).toString("base64url")}`;
  }

  function tenantIssuing(authTime: number) {
    const idToken = signedIdToken({
      iss: ISSUER,
      sub: "u1",
      aud: "client",
      iat: nowSeconds(),
      exp: nowSeconds() + 300,
      auth_time: authTime,
      acr: "urn:udibo:acr:mfa",
    });
    return introspecting(
      { sub: "u1", permissions: [], auth_time: authTime, acr: "urn:udibo:acr:mfa" },
      async (url) => {
        if (url.includes("/.well-known/")) {
          return Response.json({
            issuer: ISSUER,
            authorization_endpoint: `${ISSUER}/api/oauth2/authorize`,
            token_endpoint: `${ISSUER}/api/oauth2/token`,
            jwks_uri: `${ISSUER}/api/oauth2/jwks`,
            authorization_response_iss_parameter_supported: true,
          });
        }
        if (url === `${ISSUER}/api/oauth2/jwks`) {
          return Response.json({ keys: [idTokenJwk] });
        }
        if (url === `${ISSUER}/api/oauth2/token`) {
          return Response.json({
            access_token: "opaque",
            token_type: "Bearer",
            expires_in: 300,
            id_token: await idToken,
          });
        }
        return new Response(null, { status: 404 });
      },
    );
  }

  async function signInFrom(entry: string, authTime: number): Promise<string | null> {
    vi.stubGlobal("fetch", tenantIssuing(authTime));
    const { app } = server();
    const login = await app.request(`${ORIGIN}${entry}`);
    expect(login.status).toBe(302);
    const state = new URL(login.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const cookie = login.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
    const callback = await app.request(
      `${ORIGIN}/auth/callback?${new URLSearchParams({ code: "code", state, iss: ISSUER })}`,
      { headers: { cookie } },
    );
    expect(callback.status).toBe(302);
    return callback.headers.get("location");
  }

  it("refuses a re-authentication whose auth_time is older than the five minutes it pinned, though the callback's instance pins none", async () => {
    expect(await signInFrom("/auth/reauthenticate", nowSeconds() - FRESH_MFA_SECONDS - 65)).toBe(
      "/?sign-in=failed",
    );
  });

  it("completes a re-authentication whose auth_time is inside the five minutes it pinned", async () => {
    expect(await signInFrom("/auth/reauthenticate", nowSeconds() - 10)).toBe(
      "/settings/notifications",
    );
  });

  it("checks no age on an ordinary sign-in, which pins no max_age", async () => {
    expect(await signInFrom("/auth/login", nowSeconds() - 86_400)).toBe("/");
  });
});

describe("pageSessionOf", () => {
  it("keeps the person's id and name, and neither the session's permissions nor its tokens", () => {
    expect(
      pageSessionOf({
        isAuthenticated: true,
        user: { sub: "u1", username: "ada", name: "Ada", permissions: ["notes:publish"] },
        sessionExpiresIn: 100,
        logoutUrl: "/auth/logout",
      }),
    ).toEqual({ isAuthenticated: true, user: { sub: "u1", name: "Ada" } });
  });

  it("names who acts for the person in a support session, and no one for their own sign-in", () => {
    const session = (act: unknown) =>
      pageSessionOf({
        isAuthenticated: true,
        user: { sub: "u1", name: "Ada", act },
        sessionExpiresIn: null,
        logoutUrl: null,
      });
    expect(session({ sub: "operator-1", client_id: "dashboard" })).toStrictEqual({
      isAuthenticated: true,
      user: { sub: "u1", name: "Ada" },
      actor: { sub: "operator-1" },
    });
    for (const act of [undefined, null, "operator-1", {}, { sub: "" }, { sub: 7 }]) {
      expect(session(act)).toStrictEqual({
        isAuthenticated: true,
        user: { sub: "u1", name: "Ada" },
      });
    }
  });

  it("falls back to the username, and reads a session without a person as signed out", () => {
    expect(
      pageSessionOf({
        isAuthenticated: true,
        user: { sub: "u1", username: "ada" },
        sessionExpiresIn: null,
        logoutUrl: null,
      }),
    ).toEqual({ isAuthenticated: true, user: { sub: "u1", name: "ada" } });
    expect(
      pageSessionOf({
        isAuthenticated: true,
        user: { sub: "u1" },
        sessionExpiresIn: null,
        logoutUrl: null,
      }),
    ).toStrictEqual({ isAuthenticated: true, user: { sub: "u1" } });
    expect(
      pageSessionOf({
        isAuthenticated: true,
        user: { name: "Unidentified" },
        sessionExpiresIn: null,
        logoutUrl: null,
      }),
    ).toEqual({ isAuthenticated: false, user: null });
    expect(
      pageSessionOf({ isAuthenticated: true, user: null, sessionExpiresIn: null, logoutUrl: null }),
    ).toEqual({ isAuthenticated: false, user: null });
  });
});

describe("isSameOriginRequest", () => {
  it.each(["HEAD", "OPTIONS"])("allows a read-only %s even without origin metadata", (method) => {
    expect(isSameOriginRequest(new Request(ORIGIN, { method }), ORIGIN)).toBe(true);
  });

  it("lets safe methods through and checks a write's Origin when the browser sends no fetch metadata", () => {
    expect(isSameOriginRequest(new Request(`${ORIGIN}/`), ORIGIN)).toBe(true);
    expect(
      isSameOriginRequest(
        new Request(`${ORIGIN}/`, { method: "POST", headers: { origin: ORIGIN } }),
        ORIGIN,
      ),
    ).toBe(true);
    expect(
      isSameOriginRequest(
        new Request(`${ORIGIN}/`, { method: "POST", headers: { origin: "https://evil.example" } }),
        ORIGIN,
      ),
    ).toBe(false);
  });
});

describe("createLoadContext", () => {
  it("hands pages the signed-out state, whether a stale cookie came with the request, the links and the API", async () => {
    const built = server();
    const app = new Hono();
    app.get("*", async (c) => {
      const context = await createLoadContext(built, c);
      const { session, sessionEnded, api, links, setCookies } = context.get(requestContext);
      expect(setCookies).toEqual([]);
      const health = await api(new Request(`${ORIGIN}/healthz`));
      return c.json({ session, sessionEnded, links, health: await health.text() });
    });
    const stale = await app.request(`${ORIGIN}/notes`, {
      headers: { cookie: `${built.auth.bff.cookieName}=gone` },
    });
    expect(await stale.json()).toEqual({
      session: { isAuthenticated: false, user: null },
      sessionEnded: true,
      links: built.links,
      health: "ok",
    });
    const fresh = await app.request(`${ORIGIN}/notes`);
    expect(await fresh.json()).toMatchObject({ sessionEnded: false });
  });
});
