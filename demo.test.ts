/** Exercises the runnable demo as a fork, including sign-in and database isolation. */
import {
  assert,
  assertEquals,
  assertFalse,
  assertMatch,
  assertStringIncludes,
} from "@std/assert";
import { deadline } from "@std/async";
import { afterAll, beforeAll, describe, it } from "@std/testing/bdd";
import { Client } from "pg";

import { migrateDatabase } from "./db/migrate.ts";
import { DEMO_NOTES, DEMO_PEOPLE, seedDatabase } from "./db/seed.ts";

function seededTitles(subject: string): string[] {
  return DEMO_NOTES.filter((note) => note.subject === subject).map((note) =>
    note.title
  );
}

class Browser {
  #cookies = new Map<string, string>();

  async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set(
      "cookie",
      [...this.#cookies].map(([key, value]) => `${key}=${value}`).join("; "),
    );
    const response = await fetch(url, { ...init, headers, redirect: "manual" });
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const at = pair.indexOf("=");
      this.#cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  }

  async signIn(origin: string): Promise<void> {
    let url = `${origin}/auth/login`;
    for (let hop = 0; hop < 10; hop++) {
      const response = await this.fetch(url);
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) {
        assertEquals(response.status, 200);
        return;
      }
      url = new URL(location, url).href;
    }
    throw new Error("sign-in exceeded ten redirects");
  }

  async api(origin: string, path: string, method = "GET", body?: unknown) {
    const response = await this.fetch(`${origin}/api${path}`, {
      method,
      headers: { "x-csrf": "1", origin, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  }
}

async function stop(child: Deno.ChildProcess): Promise<void> {
  try {
    child.kill();
  } catch (error) {
    if (
      !(error instanceof TypeError || error instanceof Deno.errors.NotFound)
    ) {
      throw error;
    }
  }
  await child.status;
}

async function withDemo(
  databaseUrl: string,
  args: string[],
  run: (origin: string, printed: string) => Promise<void>,
): Promise<void> {
  const child = new Deno.Command(Deno.execPath(), {
    args: ["run", "-P=demo", "demo.ts", ...args],
    cwd: import.meta.dirname,
    env: {
      DATABASE_URL: databaseUrl,
      DENO_SERVE_ADDRESS: "tcp:127.0.0.1:0",
      OTEL_DENO: "false",
    },
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  const ready = Promise.withResolvers<string>();
  const errors = new Response(child.stderr).text();
  let printed = "";
  const drained = (async () => {
    for await (
      const chunk of child.stdout.pipeThrough(new TextDecoderStream())
    ) {
      printed += chunk;
      if (printed.includes("Ctrl-C stops the demo.")) ready.resolve(printed);
    }
    ready.reject(new Error(`Demo exited before ready: ${await errors}`));
  })();
  try {
    const output = await deadline(ready.promise, 60_000);
    const origin = output.match(
      /Open (http:\/\/127\.0\.0\.1:\d+) and choose Sign in\./,
    )?.[1];
    assert(origin, output);
    await run(origin, output);
  } finally {
    await stop(child);
    await drained;
    await errors;
  }
}

describe("the B2C demo", () => {
  const base = `b2c_demo_${crypto.randomUUID().slice(0, 8)}_%61`;
  const demoName = `${base}_demo`;
  const neighbor = `${base.replace("%61", "a")}_demo`;
  const configured = new URL(Deno.env.get("DATABASE_URL")!);
  let admin: Client;

  function connection(name: string): Client {
    const url = new URL(configured);
    url.pathname = `/${encodeURIComponent(name)}`;
    return new Client({ connectionString: url.href });
  }

  async function drop(): Promise<void> {
    if (!admin) return;
    try {
      for (const name of [base, demoName, neighbor]) {
        await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      }
    } finally {
      await admin.end();
    }
  }

  beforeAll(async () => {
    admin = connection("postgres");
    await admin.connect();
    try {
      for (const name of [base, neighbor]) {
        await admin.query(`CREATE DATABASE "${name}"`);
        const db = connection(name);
        await db.connect();
        try {
          await db.query(
            "CREATE TABLE sentinel (value text); INSERT INTO sentinel VALUES ('keep me')",
          );
        } finally {
          await db.end();
        }
      }
      configured.pathname = `/${encodeURIComponent(base)}`;
    } catch (error) {
      await drop();
      throw error;
    }
  });
  afterAll(drop);

  it("demonstrates personal authorization, persistence and isolated reset", async () => {
    let createdId = "";
    let deletedId = "";
    await withDemo(configured.href, ["ada"], async (origin, output) => {
      assertStringIncludes(output, "ada");
      assertStringIncludes(output, "ben");
      const browser = new Browser();
      await browser.signIn(origin);
      const me = await browser.api(origin, "/me");
      assertEquals(me.status, 200);
      assertEquals(me.body.subject, "ada");
      assertEquals(me.body.emailVerified, true);
      assertEquals(me.body.permissions, ["notes:publish"]);
      const seeded = await browser.api(origin, "/notes");
      assertEquals(
        seeded.body.notes.map((note: { title: string }) => note.title),
        seededTitles("ada"),
        "the demo database starts with the seed's example notes",
      );
      const created = await browser.api(origin, "/notes", "POST", {
        title: "Demo review note",
      });
      assertEquals(created.status, 201);
      createdId = created.body.note.id;
      const edited = await browser.api(origin, `/notes/${createdId}`, "PATCH", {
        body: "Reviewed in the demo.",
      });
      assertEquals(edited.status, 200);
      assertEquals(edited.body.note.body, "Reviewed in the demo.");
      deletedId = seeded.body.notes[1].id;
      const deleted = await browser.fetch(`${origin}/api/notes/${deletedId}`, {
        method: "DELETE",
        headers: { "x-csrf": "1", origin },
      });
      await deleted.body?.cancel();
      assertEquals(deleted.status, 204);
      const published = await browser.api(
        origin,
        `/notes/${createdId}/publish`,
        "POST",
      );
      assertEquals(published.status, 200);
      assertEquals(published.body.note.published, true);
      const account = await browser.api(origin, "/account", "PATCH", {
        userMetadata: { displayName: "Demo preference" },
      });
      assertEquals(account.status, 200);
      assertEquals(account.body.userMetadata.displayName, "Demo preference");
      const sessions = await browser.api(origin, "/account/sessions");
      assertEquals(sessions.status, 200);
      assertEquals(sessions.body.sessions.length, 1);
      const sensitive = await browser.api(origin, "/notification-email");
      assertEquals(sensitive.status, 403);
      assertEquals(sensitive.body.error, "reauthentication_required");
    });
    await withDemo(configured.href, ["ben"], async (origin) => {
      const browser = new Browser();
      await browser.signIn(origin);
      const me = await browser.api(origin, "/me");
      assertEquals(me.body.subject, "ben");
      assertEquals(me.body.emailVerified, false);
      assertEquals(me.body.permissions, []);
      assertEquals(
        (await browser.api(origin, "/notes", "POST", { title: "Refused" }))
          .status,
        403,
      );
      const notes = await browser.api(origin, "/notes");
      assertEquals(notes.status, 200);
      assertEquals(
        notes.body.notes.map((note: { title: string }) => note.title),
        seededTitles("ben"),
      );
      assert(
        notes.body.notes.every((note: { subject: string }) =>
          note.subject === "ben"
        ),
      );
      const own = notes.body.notes[0].id;
      assertEquals(
        (await browser.api(origin, `/notes/${own}`, "PATCH", {
          title: "Refused",
        })).status,
        403,
      );
      assertEquals(
        (await browser.api(origin, `/notes/${own}`, "DELETE")).status,
        403,
      );
      assertEquals(
        (await browser.api(
          origin,
          `/notes/${notes.body.notes[0].id}/publish`,
          "POST",
        )).status,
        403,
      );
      const foreign = await browser.api(origin, `/notes/${createdId}`);
      const unknown = await browser.api(origin, "/notes/not-a-note");
      assertEquals(foreign.status, 404);
      assertEquals(unknown, foreign);
    });
    await withDemo(configured.href, [], async (origin) => {
      const browser = new Browser();
      await browser.signIn(origin);
      const note = await browser.api(origin, `/notes/${createdId}`);
      assertEquals(note.status, 200);
      assertEquals(note.body.note.published, true);
      assertEquals(note.body.note.body, "Reviewed in the demo.");
      assertEquals(
        (await browser.api(origin, `/notes/${deletedId}`)).status,
        404,
        "a restart does not bring back an example note the person deleted",
      );
      assertEquals(
        (await browser.api(origin, "/account")).body.userMetadata,
        {},
      );
    });
    await withDemo(configured.href, ["--reset"], async (origin) => {
      const browser = new Browser();
      await browser.signIn(origin);
      assertEquals(
        (await browser.api(origin, `/notes/${createdId}`)).status,
        404,
      );
      const notes = await browser.api(origin, "/notes");
      assertEquals(
        notes.body.notes.map((note: { title: string }) => note.title),
        seededTitles("ada"),
        "a reset database is seeded again, deleted examples included",
      );
      assert(
        notes.body.notes.every((note: { published: boolean }) =>
          !note.published
        ),
      );
    });
    for (const name of [base, neighbor]) {
      const db = connection(name);
      await db.connect();
      try {
        assertEquals((await db.query("SELECT value FROM sentinel")).rows, [{
          value: "keep me",
        }]);
        assertEquals(
          (await db.query("SELECT to_regclass('public.notes') AS notes"))
            .rows[0].notes,
          null,
        );
      } finally {
        await db.end();
      }
    }
  });
});

Deno.test("seeds the example notes once, for the people the demo registers", async () => {
  const name = `b2c_seed_${crypto.randomUUID().slice(0, 8)}`;
  const maintenance = new URL(Deno.env.get("DATABASE_URL")!);
  maintenance.pathname = "/postgres";
  const admin = new Client({ connectionString: maintenance.href });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    const seeded = new URL(maintenance);
    seeded.pathname = `/${name}`;
    await migrateDatabase(seeded.href);
    await seedDatabase(seeded.href);
    await seedDatabase(seeded.href);
    const db = new Client({ connectionString: seeded.href });
    await db.connect();
    try {
      assertEquals(
        (await db.query(
          "SELECT id, subject, title, body FROM notes ORDER BY subject, created_at",
        )).rows,
        [...DEMO_NOTES],
      );
    } finally {
      await db.end();
    }
    assertEquals(
      [...new Set(DEMO_NOTES.map((note) => note.subject))],
      [...DEMO_PEOPLE],
      "every person the demo registers has example notes, and nobody else",
    );
  } finally {
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});

const REFUSAL_DEADLINE_MS = 30_000;

async function runDemoToExit(
  args: string[],
  databaseUrl: string,
): Promise<{ code: number; stderr: string }> {
  const signal = AbortSignal.timeout(REFUSAL_DEADLINE_MS);
  const { code, stderr } = await new Deno.Command(Deno.execPath(), {
    args: ["run", "-P=demo", "demo.ts", ...args],
    cwd: import.meta.dirname,
    env: { DATABASE_URL: databaseUrl, OTEL_DENO: "false" },
    stdin: "null",
    stdout: "null",
    stderr: "piped",
    signal,
  }).output();
  assertFalse(
    signal.aborted,
    `demo.ts ${args.join(" ")} did not exit within ${REFUSAL_DEADLINE_MS} ms`,
  );
  return { code, stderr: new TextDecoder().decode(stderr) };
}

Deno.test("rejects unsafe demo database names and unknown personas before connecting", async () => {
  for (const name of ["", "a".repeat(59), "界".repeat(20)]) {
    const result = await runDemoToExit(
      ["--reset"],
      `postgres://nobody@127.0.0.1:9/${encodeURIComponent(name)}`,
    );
    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, "1 to 58 UTF-8 bytes");
  }
  const result = await runDemoToExit(
    ["unknown", "--reset"],
    "postgres://nobody@127.0.0.1:9/demo",
  );
  assertEquals(result.code, 1);
  assertStringIncludes(result.stderr, "Usage: deno task demo");
});

Deno.test("exits nonzero without hanging when Postgres accepts the connection and never answers", async () => {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const held: Deno.Conn[] = [];
  const accepting = (async () => {
    try {
      for await (const connection of listener) held.push(connection);
    } catch (error) {
      if (!(error instanceof Deno.errors.BadResource)) throw error;
    }
  })();
  try {
    const result = await runDemoToExit(
      ["--reset"],
      `postgres://nobody@127.0.0.1:${listener.addr.port}/demo`,
    );
    assertEquals(result.code, 1);
    assertStringIncludes(result.stderr, "Cannot reach Postgres at");
  } finally {
    listener.close();
    await accepting;
    for (const connection of held) connection.close();
  }
});

Deno.test("the demo task runs without telemetry export, whose flush at exit can hold the process open", async () => {
  const { tasks } = JSON.parse(
    await Deno.readTextFile(new URL("./deno.json", import.meta.url)),
  );
  assertMatch(tasks.demo.command, /^OTEL_DENO=false /);
});
