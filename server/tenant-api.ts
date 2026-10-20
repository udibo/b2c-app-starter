/**
 * The calls this app makes to your tenant's own host with the signed-in
 * person's access token: OIDC UserInfo, and the account API that lets this
 * app render an account area of its own. Each answers for that person and
 * nobody else and needs no dashboard access or machine credential (UserInfo
 * needs the `profile` and `email` scopes the sign-in asks for): the person's
 * token is the whole authority, so every call takes an `Authorization` header
 * value and none takes a user id.
 *
 * A refusal a person can cause (the session they asked to end is the one they
 * are using, the link they asked to remove is their last way in, the metadata
 * is past a size limit, the attempt budget is spent: `400`, `404`, `409`,
 * `429`) comes back from a write as a value the screens render. Anything else,
 * and any non-2xx answer to a read, throws {@linkcode TenantApiError} and the
 * API answers `502`: the person cannot fix it and must not be told they can.
 *
 * @module
 */

/** What UserInfo tells this app about the signed-in person. */
export interface TenantProfile {
  sub: string;
  name?: string;
  email?: string;
  /** `true` only when the tenant says so; a missing or malformed claim reads as unverified. */
  emailVerified: boolean;
}

/** The person's own metadata. The administrator-owned bucket is never returned here. */
export interface AccountMetadata {
  userMetadata: Record<string, unknown>;
}

/** One live login session: a device the person is signed in on. */
export interface AccountSession {
  id: string;
  /** Whether this is the login the caller's own credential was issued from. */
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

/** A refusal the person caused. Branch on `reason`; `detail` is prose for developers and logs. */
export interface TenantRefusal {
  status: 400 | 404 | 409 | 429;
  /** The tenant's cause, such as `current_session` or `last_method`, or `null`. */
  reason: string | null;
  detail: string;
}

/** What a write answers: the value, or the refusal. */
export type TenantResult<T> = { ok: true; value: T } | { ok: false; refusal: TenantRefusal };

/** Thrown when a tenant call did not answer as documented; the API answers 502. */
export class TenantApiError extends Error {
  constructor(endpoint: string, status: number) {
    super(`${endpoint} answered ${status}`);
    this.name = "TenantApiError";
  }
}

const PERSON_CAUSED: readonly number[] = [400, 404, 409, 429];

function isPersonCaused(status: number): status is TenantRefusal["status"] {
  return PERSON_CAUSED.includes(status);
}

function problemIn(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? Object.fromEntries(Object.entries(parsed))
      : {};
  } catch {
    return {};
  }
}

function stringIn(problem: Record<string, unknown>, key: string): string | null {
  const value = problem[key];
  return typeof value === "string" ? value : null;
}

async function documented<T>(response: Response): Promise<T> {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the shape the tenant's account API documents (/docs/identity/b2c-app-template)
  return (await response.json()) as T;
}

/** The tenant-host calls, bound to one issuer. */
export interface TenantApi {
  /** The person's profile claims from UserInfo; needs the `profile` and `email` scopes. */
  profile(authorization: string): Promise<TenantProfile>;
  /** The person's own metadata bucket. */
  readAccount(authorization: string): Promise<AccountMetadata>;
  /** Shallow-merges `userMetadata` into the bucket; a key set to `null` is removed. */
  writeAccount(
    authorization: string,
    userMetadata: Record<string, unknown>,
  ): Promise<TenantResult<AccountMetadata>>;
  /** The person's live logins, the current one marked. */
  sessions(authorization: string): Promise<AccountSession[]>;
  /** Ends one of the person's other logins; the current one is refused with `current_session`. */
  revokeSession(authorization: string, sessionId: string): Promise<TenantResult<null>>;
  /** Ends every login but the current one and answers how many ended. */
  revokeOtherSessions(authorization: string): Promise<TenantResult<number>>;
  /** The person's linked external accounts, and whether a password remains. */
  linkedAccounts(authorization: string): Promise<LinkedAccounts>;
  /** Disconnects one linked account; the last way in is refused with `last_method`. */
  disconnectLinkedAccount(authorization: string, identityId: string): Promise<TenantResult<null>>;
}

/** The {@linkcode TenantApi} on `issuer`, your tenant's own host. */
export function createTenantApi(issuer: string): TenantApi {
  function call(
    method: string,
    path: string,
    authorization: string,
    body?: unknown,
  ): Promise<Response> {
    return fetch(`${issuer}${path}`, {
      method,
      headers:
        body === undefined
          ? { authorization }
          : { authorization, "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  async function written<T>(
    method: string,
    path: string,
    authorization: string,
    body: unknown,
    value: (response: Response) => Promise<T>,
  ): Promise<TenantResult<T>> {
    const response = await call(method, path, authorization, body);
    if (response.ok) return { ok: true, value: await value(response) };
    const text = await response.text();
    if (!isPersonCaused(response.status)) {
      throw new TenantApiError(`${method} ${path}`, response.status);
    }
    const problem = problemIn(text);
    return {
      ok: false,
      refusal: {
        status: response.status,
        reason: stringIn(problem, "reason"),
        detail: stringIn(problem, "detail") ?? `${method} ${path} answered ${response.status}`,
      },
    };
  }

  async function read<T>(path: string, authorization: string): Promise<T> {
    const response = await call("GET", path, authorization);
    if (!response.ok) {
      await response.body?.cancel();
      throw new TenantApiError(`GET ${path}`, response.status);
    }
    return await documented<T>(response);
  }

  const nothing = async (response: Response): Promise<null> => {
    await response.body?.cancel();
    return null;
  };

  return {
    async profile(authorization) {
      const claims = await read<Record<string, unknown>>("/api/oauth2/userinfo", authorization);
      return {
        sub: typeof claims.sub === "string" ? claims.sub : "",
        ...(typeof claims.name === "string" ? { name: claims.name } : {}),
        ...(typeof claims.email === "string" ? { email: claims.email } : {}),
        emailVerified: claims.email_verified === true,
      };
    },
    readAccount: (authorization) => read("/api/account", authorization),
    writeAccount: (authorization, userMetadata) =>
      written("PATCH", "/api/account", authorization, { userMetadata }, (response) =>
        documented<AccountMetadata>(response),
      ),
    async sessions(authorization) {
      const { sessions } = await read<{ sessions: AccountSession[] }>(
        "/api/account/sessions",
        authorization,
      );
      return sessions;
    },
    revokeSession: (authorization, sessionId) =>
      written(
        "DELETE",
        `/api/account/sessions/${encodeURIComponent(sessionId)}`,
        authorization,
        undefined,
        nothing,
      ),
    revokeOtherSessions: (authorization) =>
      written(
        "POST",
        "/api/account/sessions/revoke-others",
        authorization,
        undefined,
        async (response) => (await documented<{ revoked: number }>(response)).revoked,
      ),
    linkedAccounts: (authorization) => read("/api/account/linked-accounts", authorization),
    disconnectLinkedAccount: (authorization, identityId) =>
      written(
        "DELETE",
        `/api/account/linked-accounts/${encodeURIComponent(identityId)}`,
        authorization,
        undefined,
        nothing,
      ),
  };
}

/** The hosted pages this app still sends people to, absolute and each carrying the way back. */
export interface AccountLinks {
  /** Password, second factor, and connecting another external account. */
  security: string;
  /** Which applications the person has granted access to. */
  connectedApps: string;
  /** Where the person resends the verification email the write gate waits on. */
  verifyEmail: string;
}

/**
 * The hosted pages for `issuer`, each with `return_to` naming this app so the
 * page offers it as the way back. Changing a password, a second factor and
 * starting an external link hand over a credential, so they stay hosted;
 * revoking a third-party grant and resending verification have no account-API
 * equivalent yet.
 */
export function accountLinks(issuer: string, appOrigin: string): AccountLinks {
  const hosted = (path: string, returnPath: string): string =>
    `${issuer}${path}?return_to=${encodeURIComponent(`${appOrigin}${returnPath}`)}`;
  return {
    security: hosted("/security", "/settings/security"),
    connectedApps: hosted("/connected-apps", "/settings/security"),
    verifyEmail: hosted("/profile", "/"),
  };
}
