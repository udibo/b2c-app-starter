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
const HOSTILE_USERNAME = `</script><img src=x onerror=alert(1)>"'&`;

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
  #accepting: Promise<void> | undefined;
  #port = 0;

  readonly origin = `http://127.0.0.1:${this.#listener.addr.port}`;

  /** Relays to `port` from now on; calling it again points the same origin at another process. */
  relayTo(port: number): void {
    this.#port = port;
    this.#accepting ??= (async () => {
      for await (const client of this.#listener) {
        this.#relays.push(this.#relay(client, this.#port));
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
  const echoed = (async () => {
    for await (const chunk of echo) {
      for (let written = 0; written < chunk.length;) {
        written += await Deno.stderr.write(chunk.subarray(written));
      }
    }
  })();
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

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-")
    .replace(/\//g, "_").replace(/=+$/, "");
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

  cookie(name: string): string | undefined {
    return this.#cookies.get(name);
  }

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
  let appEnv: Record<string, string>;
  let heldOrigin: HeldOrigin;
  let appOrigin: string;
  const sessionSecret = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const databaseName = `b2c_app_test_${crypto.randomUUID().slice(0, 8)}`;
  /** Every access token the app has presented to the tenant for introspection. */
  const introspected = new Set<string>();

  /** Starts the app the way the README configures it, on an OS-assigned port. */
  async function startApp(
    env: Record<string, string>,
  ): Promise<
    { child: Deno.ChildProcess; port: number; echoed: Promise<void> }
  > {
    const child = new Deno.Command(Deno.execPath(), {
      args: ["run", "-P=serve", "--env-file", "main.ts"],
      cwd: import.meta.dirname,
      env: {
        ...env,
        DENO_SERVE_ADDRESS: "tcp:127.0.0.1:0",
        OTEL_DENO: "false",
      },
      stdout: "null",
      stderr: "piped",
    }).spawn();
    const listening = listeningPort(child, 30_000);
    return { child, port: await listening.port, echoed: listening.echoed };
  }

  /** Replaces the running app with one started from `env`, on the same origin and database. */
  async function restartApp(env: Record<string, string>): Promise<void> {
    await stop(app);
    await appStderr;
    const started = await startApp(env);
    app = started.child;
    appStderr = started.echoed;
    heldOrigin.relayTo(started.port);
  }

  async function setUp(): Promise<void> {
    tenantServer = Deno.serve(
      { hostname: "127.0.0.1", port: 0, onListen() {} },
      async (request) => {
        if (new URL(request.url).pathname === "/api/oauth2/introspect") {
          const token = (await request.clone().formData()).get("token");
          if (typeof token === "string") introspected.add(token);
        }
        return tenant.fetch(request);
      },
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
    await tenant.addUser({
      id: "hostile",
      username: HOSTILE_USERNAME,
      email: "hostile@example.com",
    });
    await tenant.addUser({
      id: "newcomer",
      username: "newcomer",
      email: "newcomer@example.com",
    });

    const databaseUrl = new URL(Deno.env.get("DATABASE_URL")!);
    await onDatabaseServer(`CREATE DATABASE "${databaseName}"`);
    databaseUrl.pathname = `/${databaseName}`;
    await migrateDatabase(databaseUrl.href);

    appEnv = {
      APP_ORIGIN: appOrigin,
      UDIBO_ISSUER: tenant.issuer,
      UDIBO_CLIENT_ID: CLIENT.id,
      UDIBO_CLIENT_SECRET: CLIENT.secret,
      SESSION_SECRET: sessionSecret,
      DATABASE_URL: databaseUrl.href,
    };
    const started = await startApp(appEnv);
    app = started.child;
    appStderr = started.echoed;
    heldOrigin.relayTo(started.port);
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

  const write = (userId: string, title: string, body?: string) =>
    api(userId, "/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title, body }),
    });

  const edit = (userId: string, noteId: string, changes: unknown) =>
    api(userId, `/notes/${noteId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(changes),
    });

  const remove = (userId: string, noteId: string) =>
    api(userId, `/notes/${noteId}`, { method: "DELETE" });

  interface NoteRow {
    id: string;
    subject: string;
    title: string;
    body: string;
    published: boolean;
  }

  async function onAppDatabase<T>(
    run: (client: Client) => Promise<T>,
  ): Promise<T> {
    const client = new Client({ connectionString: appEnv.DATABASE_URL });
    await client.connect();
    try {
      return await run(client);
    } finally {
      await client.end();
    }
  }

  function noteRows(subject: string): Promise<NoteRow[]> {
    return onAppDatabase(async (client) =>
      (await client.query(
        "SELECT id, subject, title, body, published FROM notes WHERE subject = $1 ORDER BY created_at, id",
        [subject],
      )).rows
    );
  }

  async function noteRow(noteId: string): Promise<NoteRow | undefined> {
    return await onAppDatabase(async (client) =>
      (await client.query(
        "SELECT id, subject, title, body, published FROM notes WHERE id = $1",
        [noteId],
      )).rows[0]
    );
  }

  async function writtenId(userId: string, title: string): Promise<string> {
    const written = await write(userId, title);
    assertEquals(written.status, 201);
    return (written.body.note as { id: string }).id;
  }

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

  it("lists no notes for a person who has written none, however often it is read, and writes no rows", async () => {
    for (let read = 0; read < 2; read++) {
      const listed = await api("newcomer", "/notes");
      assertEquals([listed.status, listed.body.notes], [200, []]);
    }
    assertEquals(await noteRows("newcomer"), []);
  });

  it("creates a note under a random id that carries nothing of the person's", async () => {
    const first = await write("ada", "With a body", "Line one\nLine two");
    const second = await write("ada", "Without a body");
    assertEquals([first.status, second.status], [201, 201]);
    const firstNote = first.body.note as NoteRow;
    const secondNote = second.body.note as NoteRow;
    const uuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    for (const note of [firstNote, secondNote]) {
      assert(
        uuid.test(note.id),
        `${note.id} is a random UUID and nothing else, so it names no subject`,
      );
    }
    assert(firstNote.id !== secondNote.id);
    assertEquals(
      [firstNote.body, secondNote.body],
      ["Line one\nLine two", ""],
    );
  });

  it("edits a person's own note, changing only the fields the edit names", async () => {
    const noteId = await writtenId("ada", "Draft title");
    const retitled = await edit("ada", noteId, { title: "  Final title  " });
    assertEquals(retitled.status, 200);
    assertEquals(
      (retitled.body.note as NoteRow).title,
      "Final title",
      "a title is stored trimmed",
    );
    const rewritten = await edit("ada", noteId, { body: "The whole idea." });
    assertEquals(rewritten.status, 200);
    const read = await api("ada", `/notes/${noteId}`);
    assertEquals(
      {
        title: (read.body.note as NoteRow).title,
        body: (read.body.note as NoteRow).body,
      },
      { title: "Final title", body: "The whole idea." },
    );
  });

  it("refuses an edit with a blank title, a body that is not text, or nothing to change, and stores nothing", async () => {
    const noteId = await writtenId("ada", "Keep me");
    const before = await noteRow(noteId);
    for (
      const changes of [
        { title: "   " },
        { title: 7 },
        { body: ["not", "text"] },
        {},
        ["title"],
      ]
    ) {
      const refused = await edit("ada", noteId, changes);
      assertEquals(
        [refused.status, refused.body.error],
        [400, "invalid_request"],
        JSON.stringify(changes),
      );
    }
    assertEquals(await noteRow(noteId), before);
    const created = await api("ada", "/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Typed body", body: 7 }),
    });
    assertEquals(created.status, 400);
    const untitled = await api("ada", "/notes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: "No title" }),
    });
    assertEquals(
      [untitled.status, untitled.body.error],
      [400, "invalid_request"],
      "a new note needs a title even when it names a body",
    );
    assertFalse(
      (await noteRows("ada")).some((note) =>
        note.title === "Typed body" || note.body === "No title"
      ),
    );
  });

  it("edits only a note's title and body, never its owner or its published state", async () => {
    const noteId = await writtenId("ada", "Mine");
    const publishing = await edit("ada", noteId, { published: true });
    assertEquals(
      [publishing.status, publishing.body.error],
      [400, "invalid_request"],
      "publishing has its own route and its own entitlement; an edit cannot reach it",
    );
    const moved = await edit("ada", noteId, {
      title: "Still mine",
      subject: "subscriber",
      published: true,
    });
    assertEquals(moved.status, 200);
    assertEquals(await noteRow(noteId), {
      id: noteId,
      subject: "ada",
      title: "Still mine",
      body: "",
      published: false,
    });
  });

  it("answers a publish that loses a race with its note's delete as for a note that does not exist", async () => {
    const statuses = new Set<number>();
    for (let round = 0; round < 40; round++) {
      const noteId = await writtenId("subscriber", `Race ${round}`);
      const [published, deleted] = await Promise.all([
        api("subscriber", `/notes/${noteId}/publish`, { method: "POST" }),
        remove("subscriber", noteId),
      ]);
      assertEquals(deleted.status, 204);
      statuses.add(published.status);
    }
    assertEquals(
      [...statuses].filter((status) => status !== 200 && status !== 404),
      [],
      "the publish either lands before the delete or finds no note; it never fails",
    );
  });

  it("answers a PATCH or DELETE on another person's note with 404, identical to an unknown id, and changes nothing", async () => {
    const noteId = await writtenId("ada", "Ada's private note");
    const before = await noteRow(noteId);
    const unknownId = crypto.randomUUID();

    const edited = await edit("subscriber", noteId, { title: "Taken over" });
    const editedUnknown = await edit("subscriber", unknownId, {
      title: "Taken over",
    });
    assertEquals([edited.status, editedUnknown.status], [404, 404]);
    assertEquals(edited.body, editedUnknown.body);

    const deleted = await remove("subscriber", noteId);
    const deletedUnknown = await remove("subscriber", unknownId);
    assertEquals([deleted.status, deletedUnknown.status], [404, 404]);
    assertEquals(deleted.body, deletedUnknown.body);

    assertEquals(
      await noteRow(noteId),
      before,
      "the other person's note is neither edited nor deleted",
    );
  });

  it("deletes a person's own note, and only that one", async () => {
    const kept = await writtenId("ada", "Kept");
    const doomed = await writtenId("ada", "Deleted");
    const deleted = await remove("ada", doomed);
    assertEquals(deleted.status, 204);
    assertEquals(await noteRow(doomed), undefined);
    assertEquals((await api("ada", `/notes/${doomed}`)).status, 404);
    assertEquals((await remove("ada", doomed)).status, 404);
    assertEquals((await noteRow(kept))?.title, "Kept");
  });

  it("refuses an edit or a delete from a person whose email is not verified, and changes nothing", async () => {
    const noteId = crypto.randomUUID();
    await onAppDatabase((client) =>
      client.query(
        "INSERT INTO notes (id, subject, title) VALUES ($1, 'unverified', 'Written before the address changed')",
        [noteId],
      )
    );
    const before = await noteRow(noteId);
    const edited = await edit("unverified", noteId, { title: "Changed" });
    const deleted = await remove("unverified", noteId);
    assertEquals(
      [edited.status, edited.body.error, deleted.status, deleted.body.error],
      [403, "forbidden", 403, "forbidden"],
    );
    assertEquals(await noteRow(noteId), before);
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

  const SESSION_COOKIE = "oauth2_session";

  async function signedIn(userId: string) {
    tenant.signInAs(userId);
    const browser = new Browser();
    const landed = await browser.follow(`${appOrigin}/auth/login`);
    await landed.body?.cancel();
    assert(browser.cookie(SESSION_COOKIE), "sign-in set the session cookie");
    return browser;
  }

  async function sessionOf(
    browser: Browser,
    origin = appOrigin,
  ): Promise<{ isAuthenticated: boolean; user?: { sub: string } }> {
    const response = await browser.fetch(`${origin}/auth/session`, {
      headers: { "x-csrf": "1" },
    });
    return await response.json();
  }

  async function sessionWithCookie(
    value: string,
  ): Promise<{ isAuthenticated: boolean }> {
    const response = await fetch(`${appOrigin}/auth/session`, {
      headers: { "x-csrf": "1", cookie: `${SESSION_COOKIE}=${value}` },
    });
    return await response.json();
  }

  async function signOut(browser: Browser, origin = appOrigin): Promise<void> {
    const response = await browser.fetch(`${origin}/auth/logout`, {
      method: "POST",
      headers: { "x-csrf": "1" },
    });
    await response.body?.cancel();
    assertEquals(response.status, 302);
  }

  async function notesStatus(browser: Browser): Promise<number> {
    const response = await browser.fetch(`${appOrigin}/api/notes`, {
      headers: { "x-csrf": "1" },
    });
    await response.body?.cancel();
    return response.status;
  }

  async function sessionRows(): Promise<Record<string, unknown>[]> {
    const client = new Client({ connectionString: appEnv.DATABASE_URL });
    await client.connect();
    try {
      return (await client.query("SELECT * FROM sessions")).rows;
    } finally {
      await client.end();
    }
  }

  it("keeps the cookie value and the tokens out of the sessions table in the clear", async () => {
    const browser = await signedIn("ada");
    assertEquals(await notesStatus(browser), 200);
    assert(introspected.size > 0, "the app introspected the session's token");

    const rows = await sessionRows();
    assert(rows.length > 0, "the sign-in wrote a session row");
    for (const row of rows) {
      assertEquals(
        Object.keys(row).sort(),
        ["data", "expires_at", "id"],
        "no column holds a token or a claim on its own",
      );
      assert(
        /^[A-Za-z0-9_-]+$/.test(String(row.data)),
        "the session data is one sealed value",
      );
    }
    const stored = JSON.stringify(rows);
    assertFalse(stored.includes(browser.cookie(SESSION_COOKIE)!));
    for (const token of introspected) {
      assertFalse(stored.includes(token), "an access token is stored as is");
    }
    assertFalse(stored.includes("accessToken"));
  });

  it("ends the session on the server at sign-out, so the old cookie value reads as signed out", async () => {
    const browser = await signedIn("ada");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    const before = (await sessionRows()).length;
    assertEquals((await sessionWithCookie(cookie)).isAuthenticated, true);

    await signOut(browser);

    assertEquals((await sessionWithCookie(cookie)).isAuthenticated, false);
    assertEquals((await sessionRows()).length, before - 1);
  });

  async function page(
    path: string,
    cookie?: string,
  ): Promise<{ response: Response; html: string }> {
    const response = await fetch(`${appOrigin}${path}`, {
      headers: cookie ? { cookie: `${SESSION_COOKIE}=${cookie}` } : {},
      redirect: "manual",
    });
    return { response, html: await response.text() };
  }

  function assertSignedInShell(html: string, name: string): void {
    assertStringIncludes(html, `${name}, account menu`);
    assertStringIncludes(html, '<nav aria-label="Primary"');
    assertStringIncludes(html, 'href="/auth/logout"');
    assertFalse(html.includes("Your session ended"));
  }

  function assertSessionEnded(html: string): void {
    assertStringIncludes(html, "Your session ended</h1>");
    assertStringIncludes(html, 'href="/auth/login?return_to=');
    assertEquals(html.match(/<h1[\s>]/g)?.length, 1);
    assertFalse(html.includes("account menu"));
    assertFalse(html.includes('href="/auth/logout"'));
    assertFalse(html.includes('<nav aria-label="Primary"'));
  }

  it("renders the signed-in shell on the server for a live session, with the person's name", async () => {
    const browser = await signedIn("ada");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    for (const path of ["/notes", "/notes/example", "/settings/security"]) {
      const { response, html } = await page(path, cookie);
      assertEquals(response.status, 200, path);
      assertSignedInShell(html, "ada");
    }
  });

  it("sends a document built from a person's session with a private, no-store policy", async () => {
    const browser = await signedIn("ada");
    const { response } = await page("/notes", browser.cookie(SESSION_COOKIE));
    assertEquals(response.headers.get("cache-control"), "private, no-store");
  });

  it("marks a redirect, a not-found page and a data request private and no-store as well", async () => {
    const browser = await signedIn("ada");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    const policy = "private, no-store";

    const redirect = await page("/", cookie);
    assertEquals(redirect.response.status, 302);
    assertEquals(redirect.response.headers.get("cache-control"), policy);

    const guard = await page("/notes");
    assertEquals(guard.response.status, 302);
    assertEquals(guard.response.headers.get("cache-control"), policy);

    const missing = await page("/nope", cookie);
    assertEquals(missing.response.status, 404);
    assertEquals(missing.response.headers.get("cache-control"), policy);

    const data = await fetch(`${appOrigin}/notes`, {
      headers: {
        cookie: `${SESSION_COOKIE}=${cookie}`,
        "x-juniper-route-id": "/",
      },
    });
    const body = await data.text();
    assertEquals(data.status, 200);
    assertEquals(data.headers.get("cache-control"), policy);
    assertStringIncludes(body, "ada");
    assertFalse(body.includes(cookie));
  });

  it("renders a path that looks like a file as a page, with the person's shell", async () => {
    const browser = await signedIn("ada");
    const { response, html } = await page(
      "/notes/x.y",
      browser.cookie(SESSION_COOKIE),
    );
    assertEquals(response.status, 200);
    assertSignedInShell(html, "ada");
    assertEquals(response.headers.get("cache-control"), "private, no-store");
  });

  it("decides what is a page from the decoded path, as routing does", async () => {
    const browser = await signedIn("ada");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    const api = await page("/%61pi/me", cookie);
    assertEquals(api.response.status, 403, "the request reached the API");
    assert(api.response.headers.get("cache-control") !== "private, no-store");
    const file = await fetch(`${appOrigin}/%66avicon.svg`, {
      headers: { cookie: `${SESSION_COOKIE}=${cookie}` },
    });
    await file.body?.cancel();
    assertEquals(file.status, 200);
    assert(file.headers.get("cache-control") !== "private, no-store");
  });

  it("escapes a username that carries markup, in the shell and in the data the page hydrates from", async () => {
    const browser = await signedIn("hostile");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    for (const path of ["/notes", "/settings"]) {
      const { html } = await page(path, cookie);
      assertSignedInShell(html, escapedHtml(HOSTILE_USERNAME));
      assertFalse(html.includes("<img"), "markup from the name is live");
      assertStringIncludes(
        html,
        "\\u003c/script>\\u003cimg src=x onerror=alert(1)>",
        "the hydration data carries the name with its angle brackets escaped",
      );
      assertEquals(
        html.match(/<\/script>/g)?.length,
        html.match(/<script/g)?.length,
        "the name closed a script element early",
      );
    }
  });

  it("leaves static files, health checks and the API out of the page policy", async () => {
    const browser = await signedIn("ada");
    const cookie = `${SESSION_COOKIE}=${browser.cookie(SESSION_COOKIE)}`;
    for (const path of ["/favicon.svg", "/healthz", "/api/me"]) {
      const response = await fetch(`${appOrigin}${path}`, {
        headers: { cookie },
      });
      await response.body?.cancel();
      assert(
        response.headers.get("cache-control") !== "private, no-store",
        path,
      );
    }
  });

  it("keeps every credential, and the session's copy of the entitlements, out of the HTML it renders for a signed-in person", async () => {
    const known = new Set(introspected);
    const browser = await signedIn("ada");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    assertEquals(await notesStatus(browser), 200);
    const sessionTokens = [...introspected].filter((token) =>
      !known.has(token)
    );
    assert(sessionTokens.length > 0, "the session's access token was read");

    for (const path of ["/notes", "/settings"]) {
      const { html } = await page(path, cookie);
      assertSignedInShell(html, "ada");
      assertFalse(html.includes(cookie), "the session cookie value");
      for (const token of sessionTokens) {
        assertFalse(html.includes(token), "the session's access token");
      }
      for (
        const field of ["accessToken", "refreshToken", "idToken", "permissions"]
      ) {
        assertFalse(html.includes(field), field);
      }
    }
  });

  it("renders the session-ended page, not the signed-in shell, once the session's row is destroyed", async () => {
    const browser = await signedIn("ada");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    assertSignedInShell((await page("/notes", cookie)).html, "ada");

    await signOut(browser);

    const { response, html } = await page("/notes", cookie);
    assertEquals(response.status, 200);
    assertSessionEnded(html);
    assertSessionEnded((await page("/settings", cookie)).html);
  });

  it("renders the session-ended page for a cookie that names no session", async () => {
    const { response, html } = await page("/notes", "not-a-session");
    assertEquals(response.status, 200);
    assertSessionEnded(html);
  });

  it("reads a session past its maximum age as signed out", async () => {
    const browser = await signedIn("ada");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    assertSignedInShell((await page("/notes", cookie)).html, "ada");

    await onAppDatabase((client) =>
      client.query(
        "UPDATE sessions SET expires_at = now() - interval '1 minute' WHERE id = encode(sha256(convert_to($1, 'UTF8')), 'hex')",
        [cookie],
      )
    );

    assertSessionEnded((await page("/notes", cookie)).html);
  });

  it("renders the landing page signed out for a visitor with no cookie, and sends a live session to notes", async () => {
    const { html } = await page("/");
    assertStringIncludes(html, "A place for your next idea</h1>");
    assertFalse(html.includes("account menu"));

    const browser = await signedIn("ada");
    const { response } = await page("/", browser.cookie(SESSION_COOKIE));
    assertEquals(response.status, 302);
    assertEquals(response.headers.get("location"), "/notes");
  });

  it("answers the same cookie from a second app process on the same database", async () => {
    const browser = await signedIn("ada");
    const cookie = browser.cookie(SESSION_COOKIE)!;
    const second = await startApp(appEnv);
    const secondOrigin = `http://127.0.0.1:${second.port}`;
    try {
      const session = await sessionOf(browser, secondOrigin);
      assertEquals(session.isAuthenticated, true);
      assertEquals(session.user?.sub, "ada");

      await signOut(browser, secondOrigin);
      assertEquals(
        (await sessionWithCookie(cookie)).isAuthenticated,
        false,
        "a sign-out on one process ends the session for the other",
      );
    } finally {
      await stop(second.child);
      await second.echoed;
    }
  });

  it("keeps a person signed in across a restart of the app", async () => {
    const browser = await signedIn("ada");
    await restartApp(appEnv);
    const session = await sessionOf(browser);
    assertEquals(session.isAuthenticated, true);
    assertEquals(session.user?.sub, "ada");
    assertEquals(await notesStatus(browser), 200);
  });

  it("confirms a person's identity again after a restart, into the same session store", async () => {
    const browser = await signedIn("ada");
    const signedInCookie = browser.cookie(SESSION_COOKIE)!;
    await restartApp(appEnv);
    const rowsBefore = (await sessionRows()).length;

    const start = await browser.fetch(`${appOrigin}/auth/reauthenticate`);
    await start.body?.cancel();
    assertEquals(start.status, 302);
    const authorize = new URL(start.headers.get("location")!);
    assertEquals(authorize.searchParams.get("max_age"), "300");
    assertEquals(
      authorize.searchParams.get("acr_values"),
      "urn:udibo:acr:mfa",
    );
    const returned = await browser.follow(authorize.href);
    await returned.body?.cancel();

    const reauthenticatedCookie = browser.cookie(SESSION_COOKIE)!;
    assert(
      reauthenticatedCookie !== signedInCookie,
      "the reauthentication's callback started a session of its own",
    );
    assertEquals((await sessionRows()).length, rowsBefore + 1);
    const session = await sessionOf(browser);
    assertEquals(session.isAuthenticated, true);
    assertEquals(session.user?.sub, "ada");
    assertEquals(await notesStatus(browser), 200);
  });

  it("keeps sessions readable across a secret rotation, and seals new ones under the new secret", async () => {
    const earlier = await signedIn("ada");
    const replacement = base64url(crypto.getRandomValues(new Uint8Array(32)));
    try {
      await restartApp({
        ...appEnv,
        SESSION_SECRET: `${replacement},${sessionSecret}`,
      });
      assertEquals(
        (await sessionOf(earlier)).isAuthenticated,
        true,
        "a session sealed under the previous secret still reads while it is listed",
      );
      const later = await signedIn("subscriber");

      await restartApp({ ...appEnv, SESSION_SECRET: replacement });
      assertEquals(
        (await sessionOf(later)).isAuthenticated,
        true,
        "a session created during the rotation was sealed under the new secret",
      );
      assertEquals(
        (await sessionOf(earlier)).isAuthenticated,
        false,
        "dropping the previous secret ends what was sealed under it",
      );
    } finally {
      await restartApp(appEnv);
    }
  });
});

Deno.test("refuses app startup without a usable SESSION_SECRET, naming it", async () => {
  const cases = [
    ["", "SESSION_SECRET is not set"],
    ["too-short", "SESSION_SECRET entries must each have at least 32 bytes"],
    ["x".repeat(31), "SESSION_SECRET entries must each have at least 32 bytes"],
    [
      "a-valid-session-secret-of-32-bytes-or-more,",
      "SESSION_SECRET is a comma-separated list",
    ],
    ["x".repeat(32), ""],
  ];
  for (const [configured, message] of cases) {
    const { code, stderr } = await new Deno.Command(Deno.execPath(), {
      args: [
        "eval",
        configured === ""
          ? 'await import("./main.ts"); Deno.exit(0);'
          : 'await import("./config.ts")',
      ],
      cwd: import.meta.dirname,
      env: {
        APP_ENV: "",
        OTEL_DENO: "false",
        APP_ORIGIN: "http://127.0.0.1:1",
        UDIBO_ISSUER: "http://127.0.0.1:1",
        UDIBO_CLIENT_ID: "boot-test",
        UDIBO_CLIENT_SECRET: "boot-test-secret",
        DATABASE_URL: "postgres://unused:unused@127.0.0.1:1/unused",
        SESSION_SECRET: configured,
      },
      stdout: "null",
      stderr: "piped",
    }).output();
    const diagnostic = new TextDecoder().decode(stderr);
    assertEquals(code, message ? 1 : 0, `SESSION_SECRET=${configured}`);
    assertStringIncludes(diagnostic, message);
  }
});

Deno.test("hides developer diagnostics when APP_ENV is unset", async () => {
  const { code, stdout, stderr } = await new Deno.Command(Deno.execPath(), {
    args: [
      "eval",
      'Deno.env.delete("APP_ENV"); const { loader } = await import("./routes/main.ts"); const { RouterContextProvider } = await import("react-router"); console.log(JSON.stringify(loader({ request: new Request("http://127.0.0.1/"), context: new RouterContextProvider() })));',
    ],
    cwd: import.meta.dirname,
    env: {
      APP_ENV: "",
      APP_ORIGIN: "http://127.0.0.1:1",
      UDIBO_ISSUER: "http://127.0.0.1:1",
      UDIBO_CLIENT_ID: "loader-test",
      UDIBO_CLIENT_SECRET: "loader-test-secret",
      SESSION_SECRET: "loader-test-session-secret-of-32-bytes-or-more",
      DATABASE_URL: "postgres://loader-test@127.0.0.1:1/loader_test",
      OTEL_DENO: "false",
    },
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(code, 0, new TextDecoder().decode(stderr));
  assertEquals(JSON.parse(new TextDecoder().decode(stdout)), {
    session: {
      isAuthenticated: false,
      user: null,
      sessionExpiresIn: null,
      logoutUrl: null,
    },
    isDevelopment: false,
  });
});
