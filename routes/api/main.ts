/**
 * This app's own API, mounted at `/api/*`. Every route sits behind
 * `bff.attachToken()` (session cookie → `Authorization` header) +
 * `resourceServer.protect()` (introspect that token against the tenant), so a
 * handler can both read the introspected claims and forward the same token to
 * the tenant's own APIs.
 *
 * The **notes** routes are this app's own domain, and
 * the five things a consumer product has to get right are all in them:
 *
 * - `GET /notes` scopes rows to the **`sub` claim**. There is no organization
 *   and no role to hide behind: the subject is the whole authorization model,
 *   and forgetting it once shows one person another person's notes.
 * - `POST /notes` refuses until the address is **verified**, which is a
 *   UserInfo claim rather than an access-token claim — so it is a call, not a
 *   field. Unverified means unverified: a missing claim never reads as proven.
 * - `POST /notes/:noteId/publish` reads the entitlement from the
 *   **`permissions` claim on the introspected token** — never from the session
 *   projection the browser holds, which was computed once at sign-in. The
 *   difference is a plan granted since: the projection still says no and this
 *   route already says yes.
 * - Every route refuses a credential with **no person behind it**. A bearer
 *   token reaches these routes with no session cookie, and a
 *   `client_credentials` one carries an application rather than an account.
 * - Every route refuses a credentialed request carrying **no `x-csrf`
 *   header**, at the mount below. The session cookie is `SameSite=Strict` and
 *   so does not travel cross-site; this is the layer for what that misses, a
 *   sibling subdomain being the same *site*.
 *
 * A note the caller does not own answers `404` exactly as an unknown id does,
 * on both routes that take an id, so the pair cannot be used to learn which
 * ids exist.
 *
 * The **notification-email** setting is also app-owned. Both reading and
 * changing it require recent, achieved MFA from the current introspected
 * credential; it is unrelated to the identity account's sign-in address.
 *
 * The **account** routes are a relay: each one forwards the caller's own token
 * to the matching endpoint on the tenant's host and hands back what it
 * answered, so this app's screens render the person's metadata, devices and
 * linked accounts instead of linking out to a hosted page for them. They carry
 * no authorization logic of their own and must not grow any — the tenant
 * answers for the credential on the request and for nobody else, which is why
 * none of them takes a subject, a user id or a tenant.
 *
 * A refusal the person can cause comes back with the tenant's own status and
 * `reason` (`current_session`, `last_method`, an exhausted attempt budget) for
 * the UI to render. Anything else raises {@linkcode TenantApiError} and this
 * app answers `502`: the person cannot fix it and must not be told they can.
 *
 * @module
 */

import { type Context, Hono } from "hono";

import type { HonoResourceServerVariables } from "@udibo/oauth2/hono/resource-server";

import { addNote, findNote, notesFor, publishNote } from "@/data/notes.ts";
import {
  notificationEmailFor,
  setNotificationEmail,
} from "@/data/notification-email.ts";
import { hasFreshMfa } from "@/oauth2/assurance.ts";
import {
  bff,
  resourceServer,
  type TenantClient,
  type TenantUser,
} from "@/oauth2/server.ts";
import {
  disconnectLinkedAccount,
  listLinkedAccounts,
  listSessions,
  readAccount,
  revokeOtherSessions,
  revokeSession,
  type TenantRefusal,
  writeAccount,
} from "@/udibo/account-api.ts";
import { accountLinks } from "@/udibo/account-links.ts";
import { fetchProfile, TenantApiError } from "@/udibo/tenant-api.ts";

const PUBLISH_PERMISSION = "notes:publish";

type ApiEnv = {
  Variables: HonoResourceServerVariables<TenantClient, TenantUser>;
};

const app = new Hono<ApiEnv>();

app.use(bff.attachToken(), resourceServer.protect());

app.use(async (c, next) => {
  if (!resourceServer.getContext(c).user) {
    return c.json({
      error: "forbidden",
      detail:
        "This app acts for a signed-in person, and a machine credential has no self.",
    }, 403);
  }
  await next();
});

app.onError((error, c) => {
  if (error instanceof TenantApiError) {
    return c.json({ error: "bad_gateway", detail: error.message }, 502);
  }
  throw error;
});

/** The signed-in person, guaranteed by the middleware above. */
function person(c: Context<ApiEnv>): TenantUser {
  return resourceServer.getContext(c).user!;
}

function authorization(c: Context<ApiEnv>): string {
  return c.req.header("authorization") ?? "";
}

function refused(c: Context<ApiEnv>, refusal: TenantRefusal): Response {
  return c.json({
    error: "refused_by_tenant",
    reason: refusal.reason,
    detail: refusal.detail,
  }, refusal.status as 400 | 404 | 409 | 429);
}

function isBucket(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

app.get("/me", async (c) => {
  const user = person(c);
  const profile = await fetchProfile(authorization(c));
  return c.json({
    subject: user.id,
    username: user.username ?? null,
    name: profile.name ?? null,
    email: profile.email ?? null,
    emailVerified: profile.emailVerified,
    permissions: user.permissions,
  });
});

app.get("/notes", async (c) => c.json({ notes: await notesFor(person(c).id) }));

app.use("/notification-email", async (c, next) => {
  if (!hasFreshMfa(person(c))) {
    return c.json({
      error: "reauthentication_required",
      detail:
        "Sign in with two factors within the last five minutes to change your notification email.",
      reauthenticateUrl: "/auth/reauthenticate",
    }, 403);
  }
  await next();
});

app.get(
  "/notification-email",
  async (c) => c.json({ email: await notificationEmailFor(person(c).id) }),
);

app.put("/notification-email", async (c) => {
  const body = await c.req.json().catch(() => null) as
    | { email?: unknown }
    | null;
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  if (email.length > 320 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return c.json({
      error: "invalid_request",
      detail: "Enter a valid email address.",
    }, 400);
  }
  await setNotificationEmail(person(c).id, email);
  return c.json({ email });
});

app.post("/notes", async (c) => {
  const profile = await fetchProfile(authorization(c));
  if (!profile.emailVerified) {
    return c.json({
      error: "forbidden",
      detail:
        "Verify your email address before writing anything. Your tenant sent a verification link when the account was created, and can send another one.",
      verifyUrl: accountLinks().verifyEmail,
    }, 403);
  }
  const body = await c.req.json().catch(() => null) as { title?: unknown };
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  if (!title) {
    return c.json({
      error: "invalid_request",
      detail: "A note needs a title.",
    }, 400);
  }
  return c.json({ note: await addNote(person(c).id, title) }, 201);
});

app.get("/notes/:noteId", async (c) => {
  const note = await findNote(c.req.param("noteId"));
  if (!note || note.subject !== person(c).id) {
    return c.json({ error: "not_found", detail: "No such note." }, 404);
  }
  return c.json({ note });
});

app.post("/notes/:noteId/publish", async (c) => {
  const user = person(c);
  const note = await findNote(c.req.param("noteId"));
  if (!note || note.subject !== user.id) {
    return c.json({ error: "not_found", detail: "No such note." }, 404);
  }

  if (!user.permissions.includes(PUBLISH_PERMISSION)) {
    return c.json({
      error: "forbidden",
      detail:
        "Publishing is part of the paid plan. This is your tenant's answer for the credential on this request, so an upgrade a moment ago already counts.",
      decidedBy: "permissions claim",
    }, 403);
  }
  return c.json({
    note: await publishNote(note),
    decidedBy: "permissions claim",
  });
});

app.get("/account", async (c) => c.json(await readAccount(authorization(c))));

app.patch("/account", async (c) => {
  const body = await c.req.json().catch(() => null) as {
    userMetadata?: unknown;
  } | null;
  if (!isBucket(body?.userMetadata)) {
    return c.json({
      error: "invalid_request",
      detail:
        "userMetadata must be an object. Only the keys it names change; a key set to null is removed.",
    }, 400);
  }
  const result = await writeAccount(authorization(c), body.userMetadata);
  return result.ok ? c.json(result.value) : refused(c, result.refusal);
});

app.get(
  "/account/sessions",
  async (c) => c.json({ sessions: await listSessions(authorization(c)) }),
);

app.delete("/account/sessions/:sessionId", async (c) => {
  const result = await revokeSession(
    authorization(c),
    c.req.param("sessionId"),
  );
  return result.ok ? c.body(null, 204) : refused(c, result.refusal);
});

app.post("/account/sessions/revoke-others", async (c) => {
  const result = await revokeOtherSessions(authorization(c));
  return result.ok
    ? c.json({ revoked: result.value })
    : refused(c, result.refusal);
});

app.get(
  "/account/linked-accounts",
  async (c) => c.json(await listLinkedAccounts(authorization(c))),
);

app.delete("/account/linked-accounts/:identityId", async (c) => {
  const result = await disconnectLinkedAccount(
    authorization(c),
    c.req.param("identityId"),
  );
  return result.ok ? c.body(null, 204) : refused(c, result.refusal);
});

export default app;
