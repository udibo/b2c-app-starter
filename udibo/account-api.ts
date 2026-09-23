/**
 * The tenant's account API, called with the signed-in person's own access
 * token. Everything here lives on `{UDIBO_ISSUER}` — your tenant's own host —
 * answers for the caller and nobody else, takes no subject selector, and is
 * refused outright for a machine credential. It is what lets this app render
 * an account area of its own instead of sending people to a hosted page.
 *
 * Nothing here needs a scope, a dashboard seat or a machine credential of
 * yours: the person's token is the whole authority, which is why every call
 * takes an `authorization` header value and none takes a user id.
 *
 * Two kinds of unhappy answer, and telling them apart is the point of
 * {@linkcode AccountMutation}. A refusal a **person** can cause — the session
 * they asked to end is the one they are using, the link they asked to remove
 * is their last way in, the metadata they typed is past the tenant's size or
 * nesting limit, they have run out of the shared attempt budget: `400`, `404`,
 * `409` and `429` — is a value your UI renders. Anything else means this app is
 * wrong about the tenant, and is raised as {@linkcode TenantApiError} for the
 * API's error handler to turn into a `502`.
 *
 * @module
 */

import { UDIBO_ISSUER } from "@/config.ts";
import { TenantApiError } from "@/udibo/tenant-api.ts";

/**
 * The person's own metadata. Sign-up answers and preferences an application
 * writes live here; the admin-owned `metadata` bucket is never returned by
 * this API, and neither bucket rides an access token.
 */
export interface AccountMetadata {
  userMetadata: Record<string, unknown>;
}

/** One live tenant login session — a device the person is signed in on. */
export interface AccountSession {
  id: string;
  /**
   * Whether this is the login the caller's own credential was issued from.
   * No row is current when that login has already ended.
   */
  current: boolean;
  createdAt: string;
  lastActiveAt: string;
  ipAddress: string | null;
  userAgent: string | null;
}

/** One external account the person can sign in with. */
export interface LinkedAccount {
  id: string;
  provider: string;
  displayName: string;
  email: string | null;
  createdAt: string;
}

/** The person's external sign-in methods, and whether a password remains. */
export interface LinkedAccounts {
  identities: LinkedAccount[];
  hasPassword: boolean;
}

/** A refusal the person caused, for this app to render as an answer. */
export interface TenantRefusal {
  status: number;
  /**
   * The tenant's machine-readable cause — `current_session`,
   * `current_session_required`, `last_method` — or `null` when it named none.
   * Branch on this rather than on the sentence, which is prose.
   */
  reason: string | null;
  detail: string;
}

/** What a write to the account API answers: the value, or the refusal. */
export type AccountMutation<T> =
  | { ok: true; value: T }
  | { ok: false; refusal: TenantRefusal };

const PERSON_CAUSED = new Set([400, 404, 409, 429]);

function call(
  method: string,
  path: string,
  authorization: string,
  body?: unknown,
): Promise<Response> {
  return fetch(`${UDIBO_ISSUER}${path}`, {
    method,
    headers: body === undefined
      ? { authorization }
      : { authorization, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function stringOf(
  problem: Record<string, unknown>,
  key: string,
): string | null {
  const value = problem[key];
  return typeof value === "string" ? value : null;
}

/**
 * The refusal body as an object, or an empty one. A refusal from the tenant is
 * `application/problem+json`, but one from something in front of it — a proxy
 * answering `429` with a page — is not, and a person who cannot sign a device
 * out must be told why rather than meeting a parse error.
 */
function problemIn(text: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed !== null && typeof parsed === "object" &&
        !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

async function mutated<T>(
  method: string,
  path: string,
  authorization: string,
  body: unknown,
  value: (response: Response) => Promise<T>,
): Promise<AccountMutation<T>> {
  const response = await call(method, path, authorization, body);
  if (response.ok) return { ok: true, value: await value(response) };
  const text = await response.text();
  if (!PERSON_CAUSED.has(response.status)) {
    throw new TenantApiError(`${method} ${path}`, response.status);
  }
  const problem = problemIn(text);
  return {
    ok: false,
    refusal: {
      status: response.status,
      reason: stringOf(problem, "reason"),
      detail: stringOf(problem, "detail") ??
        `${method} ${path} answered ${response.status}`,
    },
  };
}

/**
 * A read, which has no refusal a person could act on: the account API answers
 * a caller's own data or it does not answer, so every non-`2xx` — including
 * the ones {@linkcode mutated} would hand a write back to render — is this
 * app being wrong about the tenant. It goes through the same classification so
 * there is one place in this module that decides what a refusal is.
 */
async function answered<T>(
  method: string,
  path: string,
  authorization: string,
): Promise<T> {
  const result = await mutated<T>(
    method,
    path,
    authorization,
    undefined,
    (response) => response.json() as Promise<T>,
  );
  if (!result.ok) {
    throw new TenantApiError(`${method} ${path}`, result.refusal.status);
  }
  return result.value;
}

/**
 * The person's own metadata bucket.
 *
 * @throws {TenantApiError} when the tenant does not answer `200`
 */
export function readAccount(
  authorization: string,
): Promise<AccountMetadata> {
  return answered<AccountMetadata>("GET", "/api/account", authorization);
}

/**
 * Shallow-merges `userMetadata` into the person's own bucket and answers with
 * the bucket that resulted. A key set to `null` is deleted; a key the patch
 * does not name is left alone, so read-modify-write is not needed and two
 * screens editing different keys do not overwrite each other.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the person
 * cannot cause
 */
export function writeAccount(
  authorization: string,
  userMetadata: Record<string, unknown>,
): Promise<AccountMutation<AccountMetadata>> {
  return mutated(
    "PATCH",
    "/api/account",
    authorization,
    { userMetadata },
    (response) => response.json() as Promise<AccountMetadata>,
  );
}

/**
 * The person's live login sessions, the current one first. Device details
 * only — no token, no secret and no other person's row.
 *
 * @throws {TenantApiError} when the tenant does not answer `200`
 */
export async function listSessions(
  authorization: string,
): Promise<AccountSession[]> {
  const { sessions } = await answered<{ sessions: AccountSession[] }>(
    "GET",
    "/api/account/sessions",
    authorization,
  );
  return sessions;
}

/**
 * Ends one of the person's **other** logins. The tenant refuses the caller's
 * own with `current_session` — signing yourself out is the end-session
 * endpoint, which this app reaches through `/auth/logout` — and answers a
 * session belonging to anybody else exactly as it answers an unknown id.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the person
 * cannot cause
 */
export function revokeSession(
  authorization: string,
  sessionId: string,
): Promise<AccountMutation<null>> {
  return mutated(
    "DELETE",
    `/api/account/sessions/${encodeURIComponent(sessionId)}`,
    authorization,
    undefined,
    () => Promise.resolve(null),
  );
}

/**
 * Ends every login the person holds except the one this credential came from,
 * answering how many were ended. Refused with `current_session_required` when
 * that login has already ended, rather than becoming a global sign-out.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the person
 * cannot cause
 */
export function revokeOtherSessions(
  authorization: string,
): Promise<AccountMutation<number>> {
  return mutated(
    "POST",
    "/api/account/sessions/revoke-others",
    authorization,
    undefined,
    async (response) => (await response.json() as { revoked: number }).revoked,
  );
}

/**
 * The person's linked external accounts, and whether they still have a
 * password. Both halves matter to a disconnect button: the tenant refuses the
 * removal of a person's last usable sign-in method.
 *
 * @throws {TenantApiError} when the tenant does not answer `200`
 */
export function listLinkedAccounts(
  authorization: string,
): Promise<LinkedAccounts> {
  return answered<LinkedAccounts>(
    "GET",
    "/api/account/linked-accounts",
    authorization,
  );
}

/**
 * Disconnects one linked external account. Refused with `last_method` when it
 * is the person's last way in — a disabled provider does not count as another
 * one — and answers somebody else's id as it answers an unknown one.
 *
 * Connecting a **new** account is not here: that flow starts on the tenant's
 * hosted security page, because it ends at another identity provider and has
 * to begin on an origin the tenant registered.
 *
 * @throws {TenantApiError} when the tenant refuses for a reason the person
 * cannot cause
 */
export function disconnectLinkedAccount(
  authorization: string,
  identityId: string,
): Promise<AccountMutation<null>> {
  return mutated(
    "DELETE",
    `/api/account/linked-accounts/${encodeURIComponent(identityId)}`,
    authorization,
    undefined,
    () => Promise.resolve(null),
  );
}
