/**
 * This app's own tests, run with `deno task test` against a fake tenant
 * from `@udibo/oauth2/testing`. They start the app as a subprocess configured
 * the way the README configures it, on a throwaway database created on
 * `DATABASE_URL`'s server, and drive it as a browser and as an API client.
 * The fake also models the account API used by the demo.
 *
 * @module
 */

import {
  assert,
  assertEquals,
  assertFalse,
  assertStringIncludes,
} from "@std/assert";
import { afterAll, beforeAll, describe, it } from "@std/testing/bdd";
import { Client } from "pg";

import { createFakeTenant, type FakeTenant } from "@udibo/oauth2/testing";

import { pageTitle, REALM } from "./brand.ts";
import { migrateDatabase } from "./db/migrate.ts";

const CLIENT = { id: "b2c-app", secret: "b2c-app-secret" };

function closeQuietly(connection: Deno.Conn): void {
  try {
    connection.close();
  } catch (error) {
    if (!(error instanceof Deno.errors.BadResource)) throw error;
  }
}

async function pump(from: Deno.TcpConn, to: Deno.TcpConn): Promise<void> {
  const buffer = new Uint8Array(64 * 1024);
  for (let read; (read = await from.read(buffer)) !== null;) {
    for (let written = 0; written < read;) {
      written += await to.write(buffer.subarray(written, read));
    }
  }
  await to.closeWrite();
}

/**
 * A loopback origin this suite holds for its whole run, relaying each
 * connection byte for byte to the port the app listens on. The app's origin
 * has to exist before the app starts, and a port found free and released for
 * the app to bind can be taken first by any process on the machine, which then
 * answers as this app.
 */
class HeldOrigin {
  readonly #listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  readonly #connections = new Set<Deno.Conn>();
  readonly #relays: Promise<void>[] = [];
  #accepting: Promise<void> = Promise.resolve();

  readonly origin = `http://127.0.0.1:${this.#listener.addr.port}`;

  relayTo(port: number): void {
    this.#accepting = (async () => {
      for await (const client of this.#listener) {
        this.#relays.push(this.#relay(client, port));
      }
    })();
  }

  async #relay(client: Deno.TcpConn, port: number): Promise<void> {
    this.#connections.add(client);
    const app = await Deno.connect({ hostname: "127.0.0.1", port }).catch(
      () => null,
    );
    if (!app) return closeQuietly(client);
    this.#connections.add(app);
    try {
      await Promise.all([pump(client, app), pump(app, client)]).catch(() =>
        undefined
      );
    } finally {
      closeQuietly(client);
      closeQuietly(app);
    }
  }

  async close(): Promise<void> {
    this.#listener.close();
    await this.#accepting;
    this.#connections.forEach(closeQuietly);
    await Promise.allSettled(this.#relays);
    this.#connections.forEach(closeQuietly);
  }
}

/**
 * Echoes a child's stderr and resolves with the port named by the
 * `Listening on` line `Deno.serve` prints once it has bound, or rejects if the
 * child exits or `timeoutMs` passes before it prints one.
 */
function listeningPort(
  child: Deno.ChildProcess,
  timeoutMs: number,
): { port: Promise<number>; echoed: Promise<void> } {
  const { promise: port, resolve, reject } = Promise.withResolvers<number>();
  AbortSignal.timeout(timeoutMs).addEventListener("abort", () =>
    reject(
      new Error(`the app did not print Listening on within ${timeoutMs}ms`),
    ));
  const [echo, scan] = child.stderr.tee();
  const echoed = echo.pipeTo(Deno.stderr.writable, { preventClose: true });
  (async () => {
    let text = "";
    for await (const chunk of scan.pipeThrough(new TextDecoderStream())) {
      text += chunk;
      const listening = text.match(
        /Listening on http:\/\/127\.0\.0\.1:(\d+)\//,
      );
      if (listening) return resolve(Number(listening[1]));
    }
    reject(new Error("the app exited before it listened; see its stderr"));
  })();
  return { port, echoed };
}

async function stop(child: Deno.ChildProcess): Promise<void> {
  try {
    child.kill();
  } catch (error) {
    const exited = error instanceof TypeError ||
      error instanceof Deno.errors.NotFound;
    if (!exited) throw error;
  }
  await child.status;
}

async function onDatabaseServer(sql: string): Promise<void> {
  const maintenance = new URL(Deno.env.get("DATABASE_URL")!);
  maintenance.pathname = "/postgres";
  const client = new Client({ connectionString: maintenance.href });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

/** A cookie jar that follows redirects itself, so each hop's cookies land. */
class Browser {
  #cookies = new Map<string, string>();

  async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.#cookies.size > 0) {
      headers.set(
        "cookie",
        [...this.#cookies].map(([name, value]) => `${name}=${value}`).join(
          "; ",
        ),
      );
    }
    const response = await fetch(url, {
      ...init,
      headers,
      redirect: "manual",
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const at = pair.indexOf("=");
      this.#cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  }

  async follow(url: string): Promise<Response> {
    let response = await this.fetch(url);
    for (let hop = 0; response.headers.has("location") && hop < 10; hop++) {
      await response.body?.cancel();
      url = new URL(response.headers.get("location")!, url).href;
      response = await this.fetch(url);
    }
    return response;
  }
}

/** `text` as React writes it into HTML. */
function escapedHtml(text: string): string {
  const entities: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#x27;",
  };
  return text.replace(/[&<>"']/g, (character) => entities[character]);
}

describe("the b2c app", () => {
  let tenant: FakeTenant;
  let tenantServer: Deno.HttpServer<Deno.NetAddr>;
  let app: Deno.ChildProcess;
  let appStderr: Promise<void>;
  let heldOrigin: HeldOrigin;
  let appOrigin: string;
  const databaseName = `b2c_app_test_${crypto.randomUUID().slice(0, 8)}`;

  async function setUp(): Promise<void> {
    tenantServer = Deno.serve(
      { hostname: "127.0.0.1", port: 0, onListen() {} },
      (request) => tenant.fetch(request),
    );
    tenant = await createFakeTenant({
      issuer: `http://127.0.0.1:${tenantServer.addr.port}`,
    });
    heldOrigin = new HeldOrigin();
    appOrigin = heldOrigin.origin;
    await tenant.addClient({
      ...CLIENT,
      redirectUris: [`${appOrigin}/auth/callback`],
    });
    await tenant.addUser({
      id: "ada",
      username: "ada",
      name: "Ada Lovelace",
      email: "ada@example.com",
    });
    await tenant.addUser({
      id: "subscriber",
      username: "subscriber",
      email: "subscriber@example.com",
      permissions: ["notes:publish"],
    });
    await tenant.addUser({
      id: "unverified",
      username: "unverified",
      email: "unverified@example.com",
      emailVerified: false,
    });

    const databaseUrl = new URL(Deno.env.get("DATABASE_URL")!);
    await onDatabaseServer(`CREATE DATABASE "${databaseName}"`);
    databaseUrl.pathname = `/${databaseName}`;
    await migrateDatabase(databaseUrl.href);

    app = new Deno.Command(Deno.execPath(), {
      args: ["run", "-P=serve", "--env-file", "main.ts"],
      cwd: import.meta.dirname,
      env: {
        APP_ORIGIN: appOrigin,
        UDIBO_ISSUER: tenant.issuer,
        UDIBO_CLIENT_ID: CLIENT.id,
        UDIBO_CLIENT_SECRET: CLIENT.secret,
        DATABASE_URL: databaseUrl.href,
        DENO_SERVE_ADDRESS: "tcp:127.0.0.1:0",
      },
      stdout: "null",
      stderr: "piped",
    }).spawn();
    const listening = listeningPort(app, 30_000);
    appStderr = listening.echoed;
    heldOrigin.relayTo(await listening.port);
  }

  async function tearDown(): Promise<void> {
    await heldOrigin?.close();
    if (app) await stop(app);
    await appStderr;
    await tenantServer?.shutdown();
    await onDatabaseServer(
      `DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`,
    );
  }

  beforeAll(async () => {
    try {
      await setUp();
    } catch (error) {
      await tearDown();
      throw error;
    }
  });

  afterAll(tearDown);

  async function api(
    userId: string | null,
    path: string,
    init: RequestInit = {},
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const headers = new Headers(init.headers);
    if (userId) {
      headers.set(
        "authorization",
        `Bearer ${await tenant.issueAccessToken({
          clientId: CLIENT.id,
          userId,
          scope: "openid profile email",
        })}`,
      );
    }
    const response = await fetch(`${appOrigin}/api${path}`, {
      ...init,
      headers,
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : {} };
  }

  const write = (userId: string, title: string) =>
    api(userId, "/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title }),
    });

  it("serves health checks without authentication even with an unrelated Host", async () => {
    const response = await fetch(`${appOrigin}/healthz`, {
      headers: { host: "health.example" },
    });
    assertEquals(response.status, 200);
    assertEquals(await response.text(), "ok");
  });

  it("names itself from brand.ts in its page title and its API realm, and serves its favicon", async () => {
    const page = await fetch(`${appOrigin}/`);
    const html = await page.text();
    assertStringIncludes(
      html,
      `<title>${escapedHtml(pageTitle())}</title>`,
    );
    assertStringIncludes(html, '<link rel="icon" href="/favicon.svg"');

    const favicon = await fetch(`${appOrigin}/favicon.svg`);
    await favicon.body?.cancel();
    assertEquals(favicon.status, 200);
    assertStringIncludes(
      favicon.headers.get("content-type") ?? "",
      "image/svg+xml",
    );

    const refused = await fetch(`${appOrigin}/api/me`);
    await refused.body?.cancel();
    assertEquals(refused.status, 401);
    assertStringIncludes(
      refused.headers.get("www-authenticate") ?? "",
      `realm="${REALM}"`,
    );
  });

  it("renders the landing and protects notes and settings before JavaScript", async () => {
    const landing = await fetch(`${appOrigin}/`);
    const html = await landing.text();
    assertStringIncludes(html, "Get started");
    assertStringIncludes(html, "/auth/login?prompt=create");
    assertStringIncludes(html, 'href="/auth/login"');
    assertEquals(html.match(/<h1[\s>]/g)?.length, 1);
    assertStringIncludes(html, "A place for your next idea</h1>");
    assertFalse(html.includes("Loading…"));
    assertFalse(html.includes("Checking whether you are signed in"));
    assertFalse(html.includes("How this page was authorized"));
    for (
      const path of [
        "/notes",
        "/notes/example",
        "/settings",
        "/settings/notifications",
        "/settings/security",
      ]
    ) {
      const response = await fetch(`${appOrigin}${path}?from=bookmark`, {
        redirect: "manual",
      });
      await response.body?.cancel();
      assertEquals(response.status, 302);
      assertEquals(
        response.headers.get("location"),
        `/auth/login?return_to=${encodeURIComponent(`${path}?from=bookmark`)}`,
      );
    }
  });

  it("answers an unknown page with the not-found page and a way home", async () => {
    const response = await fetch(`${appOrigin}/nope`);
    const html = await response.text();
    assertEquals(response.status, 404);
    assertEquals(html.match(/<h1[\s>]/g)?.length, 1);
    assertStringIncludes(html, "Page not found</h1>");
    assertStringIncludes(html, 'href="/"');
  });

  it("takes a signed-in landing visitor to notes and returns hosted security flows to settings", async () => {
    tenant.signInAs("ada");
    const browser = new Browser();
    const signedIn = await browser.follow(`${appOrigin}/auth/login`);
    await signedIn.body?.cancel();
    const landing = await browser.fetch(`${appOrigin}/`);
    await landing.body?.cancel();
    assertEquals(landing.status, 302);
    assertEquals(landing.headers.get("location"), "/notes");
    const security = await browser.fetch(`${appOrigin}/settings/security`);
    const html = await security.text();
    assertEquals(security.status, 200);
    const back = encodeURIComponent(`${appOrigin}/settings/security`);
    assertStringIncludes(html, `${tenant.issuer}/security?return_to=${back}`);
    assertStringIncludes(
      html,
      `${tenant.issuer}/connected-apps?return_to=${back}`,
    );
    assertFalse(html.includes("How this page was authorized"));
  });

  it("signs a person in through the tenant and back to a session of their own", async () => {
    tenant.signInAs("ada");
    const browser = new Browser();
    const landed = await browser.follow(`${appOrigin}/auth/login`);
    await landed.body?.cancel();
    const session = await browser.fetch(`${appOrigin}/auth/session`, {
      headers: { "x-csrf": "1" },
    });
    const body = await session.json();
    assertEquals(body.isAuthenticated, true);
    assertEquals(body.user.sub, "ada");
  });

  it("sends the session cookie on the navigation back from the tenant", async () => {
    tenant.signInAs("ada");
    const browser = new Browser();
    let url = `${appOrigin}/notes`;
    let callback: Response | null = null;
    for (let hop = 0; hop < 10 && !callback; hop++) {
      const response = await browser.fetch(url);
      await response.body?.cancel();
      if (url.startsWith(`${appOrigin}/auth/callback`)) callback = response;
      else url = new URL(response.headers.get("location")!, url).href;
    }
    assert(callback, "sign-in never reached this app's callback");
    assertEquals(callback.headers.get("location"), "/notes");
    const cookies = callback.headers.getSetCookie();
    assert(cookies.length > 0, "the callback set no session cookie");
    for (const cookie of cookies) {
      assertStringIncludes(
        cookie.toLowerCase(),
        "samesite=lax",
        "a SameSite=Strict session cookie is withheld on the tenant's redirect back, so the guarded page sends the person to sign in again, forever",
      );
    }
  });

  it("reads the person's profile from UserInfo, not from the token", async () => {
    const { status, body } = await api("ada", "/me");
    assertEquals(status, 200);
    assertEquals(body.name, "Ada Lovelace");
    assertEquals(body.email, "ada@example.com");
    assertEquals(body.emailVerified, true);
  });

  it("refuses writing to a person whose email is not verified", async () => {
    assertEquals((await write("unverified", "A first note")).status, 403);
  });

  it("keeps each person's notes to themselves", async () => {
    const written = await write("ada", "Ada's note");
    assertEquals(written.status, 201);
    const id = (written.body.note as { id: string }).id;
    assertEquals((await api("ada", `/notes/${id}`)).status, 200);
    assertEquals((await api("subscriber", `/notes/${id}`)).status, 404);
  });

  it("publishes only for a person whose claim carries notes:publish", async () => {
    const own = await write("ada", "Unpublishable");
    const ownId = (own.body.note as { id: string }).id;
    assertEquals(
      (await api("ada", `/notes/${ownId}/publish`, { method: "POST" })).status,
      403,
    );
    const paid = await write("subscriber", "Publishable");
    const paidId = (paid.body.note as { id: string }).id;
    assertEquals(
      (await api("subscriber", `/notes/${paidId}/publish`, { method: "POST" }))
        .status,
      200,
    );
  });

  it("asks for a fresh second factor before a notification-email change", async () => {
    const { status, body } = await api("ada", "/notification-email", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "new@example.com" }),
    });
    assertEquals(status, 403);
    assertEquals(body.error, "reauthentication_required");
  });
});

Deno.test("hides developer diagnostics when APP_ENV is unset", async () => {
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: [
      "eval",
      'Deno.env.delete("APP_ENV"); const { loader } = await import("./routes/main.ts"); console.log(JSON.stringify(loader({ request: new Request("http://127.0.0.1/") })));',
    ],
    cwd: import.meta.dirname,
    env: {
      APP_ENV: "",
      APP_ORIGIN: "http://127.0.0.1:1",
      UDIBO_ISSUER: "http://127.0.0.1:1",
      UDIBO_CLIENT_ID: "loader-test",
      UDIBO_CLIENT_SECRET: "loader-test-secret",
      DATABASE_URL: "postgres://loader-test@127.0.0.1:1/loader_test",
      OTEL_DENO: "false",
    },
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(code, 0, new TextDecoder().decode(stderr));
  assertEquals(JSON.parse(new TextDecoder().decode(stdout)), {
    hasSession: false,
    isDevelopment: false,
  });
});
