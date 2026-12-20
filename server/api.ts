/**
 * This app's own API at `/api/*`. Every route sits behind `bff.attachToken()`
 * (session cookie to `Authorization` header, and an `x-csrf` header required
 * with the cookie) and `resourceServer.protect()` (introspect that token), so
 * a handler reads the validated subject and can forward the same token to the
 * tenant.
 *
 * The rules a consumer product has to get right are all here:
 *
 * - Notes are scoped to the token's subject. There is no organization or role
 *   to hide behind: forgetting the subject once shows one person another's
 *   notes. A note the caller does not own answers 404, exactly like one that
 *   does not exist, on every route that takes an id.
 * - Creating, editing and deleting a note wait until the address is verified.
 *   Verification is a UserInfo claim, not an access-token claim, so the gate is
 *   a call, and a missing answer reads as unverified.
 * - Publishing reads `notes:publish` from the request's own introspected
 *   token, never from the copy of the session computed at sign-in, so a role
 *   granted since already counts.
 * - The notification email, read or written, needs a second factor within the
 *   last five minutes on the current credential.
 * - A credential with no person behind it (a machine token) is refused.
 *
 * The account routes relay the caller's own token to the tenant and hand back
 * what it answered; they hold no authorization logic of their own.
 *
 * @module
 */

import { Hono } from "hono";
import type { Context } from "hono";

import type { NoteChanges, NoteStore } from "./data/notes.ts";
import type { NotificationEmailStore } from "./data/notification-email.ts";
import { hasFreshMfa } from "./oauth2.ts";
import type { Auth, ProtectedEnv, TenantUser } from "./oauth2.ts";
import { TenantApiError } from "./tenant-api.ts";
import type { AccountLinks, TenantApi, TenantRefusal } from "./tenant-api.ts";

/** The permission publishing a note requires. */
export const PUBLISH_PERMISSION = "notes:publish";

/** The longest notification address the API stores. */
export const EMAIL_LIMIT = 320;

/** What {@linkcode createApi} needs. */
export interface ApiDependencies {
  auth: Auth;
  tenant: TenantApi;
  notes: NoteStore;
  notificationEmails: NotificationEmailStore;
  links: AccountLinks;
}

/** The fields a note write names, or the sentence that refuses it. */
export function noteFields(
  raw: unknown,
  { titleRequired }: { titleRequired: boolean },
): NoteChanges | string {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return "Send the note as a JSON object.";
  }
  const title: unknown = Reflect.get(raw, "title");
  const body: unknown = Reflect.get(raw, "body");
  const changes: NoteChanges = {};
  if (title !== undefined || titleRequired) {
    if (typeof title !== "string" || !title.trim()) return "A note needs a title.";
    changes.title = title.trim();
  }
  if (body !== undefined) {
    if (typeof body !== "string") return "A note's body is text.";
    changes.body = body;
  }
  if (Object.keys(changes).length === 0) return "Name a title or a body to change.";
  return changes;
}

/** Whether `email` is an address the notification setting accepts. */
export function isEmailAddress(email: string): boolean {
  return email.length <= EMAIL_LIMIT && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/** The `/api` routes; mount them at `/api`. */
export function createApi(deps: ApiDependencies): Hono<ProtectedEnv> {
  const { auth, tenant, notes, notificationEmails, links } = deps;
  const app = new Hono<ProtectedEnv>();

  app.use(auth.bff.attachToken(), auth.resourceServer.protect());

  app.use(async (c, next) => {
    if (!auth.resourceServer.getContext(c).user) {
      return c.json(
        {
          error: "forbidden",
          detail: "This app acts for a signed-in person, and a machine credential has no self.",
        },
        403,
      );
    }
    return await next();
  });

  app.onError((error, c) => {
    if (error instanceof TenantApiError) {
      return c.json({ error: "bad_gateway", detail: error.message }, 502);
    }
    throw error;
  });

  const authorization = (c: Context<ProtectedEnv>): string =>
    `Bearer ${auth.resourceServer.getContext(c).token.accessToken.expose()}`;
  const person = (c: Context<ProtectedEnv>): TenantUser => {
    const user = auth.resourceServer.getContext(c).user;
    if (!user) throw new Error("The person guard did not run.");
    return user;
  };
  const noteId = (c: Context<ProtectedEnv>): string => c.req.param("noteId") ?? "";

  const refused = (c: Context<ProtectedEnv>, refusal: TenantRefusal): Response =>
    c.json(
      { error: "refused_by_tenant", reason: refusal.reason, detail: refusal.detail },
      refusal.status,
    );
  const invalid = (c: Context<ProtectedEnv>, detail: string): Response =>
    c.json({ error: "invalid_request", detail }, 400);
  const noSuchNote = (c: Context<ProtectedEnv>): Response =>
    c.json({ error: "not_found", detail: "No such note." }, 404);

  async function unverified(c: Context<ProtectedEnv>): Promise<Response | null> {
    if ((await tenant.profile(authorization(c))).emailVerified) return null;
    return c.json(
      {
        error: "forbidden",
        code: "email_unverified",
        detail:
          "Verify your email address before writing anything. Your tenant sent a verification link when the account was created, and can send another one.",
        verifyUrl: links.verifyEmail,
      },
      403,
    );
  }

  app.get("/me", async (c) => {
    const user = person(c);
    const profile = await tenant.profile(authorization(c));
    return c.json({
      subject: user.id,
      username: user.username ?? null,
      name: profile.name ?? null,
      email: profile.email ?? null,
      emailVerified: profile.emailVerified,
      permissions: user.permissions,
    });
  });

  app.get("/notes", async (c) => c.json({ notes: await notes.forSubject(person(c).id) }));

  app.post("/notes", async (c) => {
    const refusal = await unverified(c);
    if (refusal) return refusal;
    const fields = noteFields(await c.req.json().catch(() => null), { titleRequired: true });
    if (typeof fields === "string") return invalid(c, fields);
    const note = await notes.add(person(c).id, {
      title: fields.title ?? "",
      body: fields.body ?? "",
    });
    return c.json({ note }, 201);
  });

  app.get("/notes/:noteId", async (c) => {
    const note = await notes.find(person(c).id, noteId(c));
    return note ? c.json({ note }) : noSuchNote(c);
  });

  app.patch("/notes/:noteId", async (c) => {
    const refusal = await unverified(c);
    if (refusal) return refusal;
    const changes = noteFields(await c.req.json().catch(() => null), { titleRequired: false });
    if (typeof changes === "string") return invalid(c, changes);
    const note = await notes.update(person(c).id, noteId(c), changes);
    return note ? c.json({ note }) : noSuchNote(c);
  });

  app.delete("/notes/:noteId", async (c) => {
    const refusal = await unverified(c);
    if (refusal) return refusal;
    return (await notes.remove(person(c).id, noteId(c))) ? c.body(null, 204) : noSuchNote(c);
  });

  app.post("/notes/:noteId/publish", async (c) => {
    const user = person(c);
    if (!(await notes.find(user.id, noteId(c)))) return noSuchNote(c);
    if (!user.permissions.includes(PUBLISH_PERMISSION)) {
      return c.json(
        {
          error: "forbidden",
          code: "publish_forbidden",
          detail: "You do not have permission to publish this note.",
          decidedBy: "permissions claim",
        },
        403,
      );
    }
    const note = await notes.publish(user.id, noteId(c));
    return note ? c.json({ note, decidedBy: "permissions claim" }) : noSuchNote(c);
  });

  app.use("/notification-email", async (c, next) => {
    if (!hasFreshMfa(person(c))) {
      return c.json(
        {
          error: "reauthentication_required",
          detail:
            "Sign in with two factors within the last five minutes to change your notification email.",
          reauthenticateUrl: "/auth/reauthenticate",
        },
        403,
      );
    }
    return await next();
  });

  app.get("/notification-email", async (c) =>
    c.json({ email: await notificationEmails.read(person(c).id) }),
  );

  app.put("/notification-email", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const raw: unknown =
      typeof body === "object" && body !== null ? Reflect.get(body, "email") : "";
    const email = typeof raw === "string" ? raw.trim() : "";
    if (!isEmailAddress(email)) return invalid(c, "Enter a valid email address.");
    await notificationEmails.write(person(c).id, email);
    return c.json({ email });
  });

  app.get("/account", async (c) => c.json(await tenant.readAccount(authorization(c))));

  app.patch("/account", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const bucket: unknown =
      typeof body === "object" && body !== null ? Reflect.get(body, "userMetadata") : undefined;
    if (typeof bucket !== "object" || bucket === null || Array.isArray(bucket)) {
      return invalid(
        c,
        "userMetadata must be an object. Only the keys it names change; a key set to null is removed.",
      );
    }
    const result = await tenant.writeAccount(
      authorization(c),
      Object.fromEntries(Object.entries(bucket)),
    );
    return result.ok ? c.json(result.value) : refused(c, result.refusal);
  });

  app.get("/account/sessions", async (c) =>
    c.json({ sessions: await tenant.sessions(authorization(c)) }),
  );

  app.delete("/account/sessions/:sessionId", async (c) => {
    const result = await tenant.revokeSession(authorization(c), c.req.param("sessionId"));
    return result.ok ? c.body(null, 204) : refused(c, result.refusal);
  });

  app.post("/account/sessions/revoke-others", async (c) => {
    const result = await tenant.revokeOtherSessions(authorization(c));
    return result.ok ? c.json({ revoked: result.value }) : refused(c, result.refusal);
  });

  app.get("/account/linked-accounts", async (c) =>
    c.json(await tenant.linkedAccounts(authorization(c))),
  );

  app.delete("/account/linked-accounts/:identityId", async (c) => {
    const result = await tenant.disconnectLinkedAccount(
      authorization(c),
      c.req.param("identityId"),
    );
    return result.ok ? c.body(null, 204) : refused(c, result.refusal);
  });

  return app;
}
