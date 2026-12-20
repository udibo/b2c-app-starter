/**
 * Wires this app to your tenant: a confidential OAuth2 client that discovers
 * the tenant's endpoints, the backend-for-frontend that owns the browser
 * session cookie (tokens never reach the browser), a resource server that
 * validates the session's access token by introspection, and the
 * re-authentication entry point a sensitive change sends people through.
 *
 * Introspection carries the subject, the permissions and the evidence of how
 * the person signed in, and nothing about their profile: no name, no email,
 * no verification state. Those come from UserInfo (`tenant-api.ts`).
 *
 * @module
 */

import type { Handler } from "hono";

import { DirectClient, MemoryDiscoveryCache } from "@udibo/oauth2/client";
import { HonoBff } from "@udibo/oauth2/hono/bff";
import { HonoResourceServer } from "@udibo/oauth2/hono/resource-server";
import type { HonoResourceServerVariables } from "@udibo/oauth2/hono/resource-server";
import { IntrospectionTokenReader } from "@udibo/oauth2/server/resource";

import { REALM } from "../app/brand.ts";
import type { Config } from "./config.ts";
import type { Database } from "./db/client.ts";
import { pendingSignInStorage } from "./pending-sign-ins.ts";
import { DatabaseSessionStore } from "./session-store.ts";

/** The authentication context a fresh second factor is reported with. */
export const MFA_ACR = "urn:udibo:acr:mfa";

/** Two-step sign-in with a passkey among the factors; it meets every check {@linkcode MFA_ACR} meets. */
export const PHISHING_RESISTANT_ACR = "urn:udibo:acr:phr";

/** How recent, in seconds, a second factor must be for a sensitive change. */
export const FRESH_MFA_SECONDS = 300;

/** The signed-in person as this app sees them, projected from introspection. */
export interface TenantUser {
  id: string;
  username?: string;
  /** The `permissions` claim, resolved when the token is introspected, so a role granted since sign-in counts. */
  permissions: string[];
  /** `auth_time`: when the person last authenticated, in seconds. */
  authTime?: number;
  /** `acr`: the authentication context they achieved. */
  acr?: string;
}

/** The OAuth2 client a token was issued to. */
export interface TenantClient {
  id: string;
}

/** The Hono variables a protected route reads its caller from. */
export interface ProtectedEnv {
  Variables: HonoResourceServerVariables<{ client: TenantClient; user: TenantUser }>;
}

/** The authentication pieces {@linkcode createAuth} builds. */
export interface Auth {
  bff: HonoBff;
  resourceServer: HonoResourceServer<{ client: TenantClient; user: TenantUser }>;
  /** `GET /auth/reauthenticate`: a sign-in that pins `max_age=300` and the second-factor context. */
  reauthenticate: Handler;
}

// At your tenant's limits (500 permissions of 120 characters, 500 tenant-wide roles of 100) an introspection answer reaches about 165 KB.
const MAX_INTROSPECTION_BYTES = 256 * 1024;

function strings(claim: unknown): string[] {
  return Array.isArray(claim) ? claim.filter((entry) => typeof entry === "string") : [];
}

function string(claim: unknown): string | undefined {
  return typeof claim === "string" ? claim : undefined;
}

/**
 * Whether the credential on this request proves a second factor within the
 * last five minutes. Unknown, future, fractional, stale or weaker evidence
 * proves nothing.
 */
export function hasFreshMfa(user: TenantUser, now: number = Date.now()): boolean {
  const verifiedAt = user.authTime;
  const twoStep = user.acr === MFA_ACR || user.acr === PHISHING_RESISTANT_ACR;
  if (!twoStep || verifiedAt === undefined || !Number.isSafeInteger(verifiedAt)) {
    return false;
  }
  const age = Math.floor(now / 1000) - verifiedAt;
  return age >= 0 && age <= FRESH_MFA_SECONDS;
}

/**
 * The client, session and token validation for `config`, keeping sessions in
 * `db`. Introspection is one round trip per API request; cache it or validate
 * the tenant's JWTs locally if that cost matters to you.
 *
 * `prompt` is the one authorize parameter a sign-in link may choose, so
 * **Get started** (`/auth/login?prompt=create`) opens sign-up inside the same
 * authorization request. Signing out also ends the login at your tenant, so
 * the next sign-in asks again.
 */
export function createAuth(config: Config, db: Database): Auth {
  const tokenReader = new IntrospectionTokenReader<{ client: TenantClient; user: TenantUser }>({
    introspectionEndpoint: `${config.issuer}/api/oauth2/introspect`,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    maxResponseBytes: MAX_INTROSPECTION_BYTES,
    getClient: (data) => ({ id: data.client_id ?? "" }),
    getUser: (data) =>
      data.sub
        ? {
            id: data.sub,
            username: string(data.username),
            permissions: strings(data.permissions),
            authTime: typeof data.auth_time === "number" ? data.auth_time : undefined,
            acr: string(data.acr),
          }
        : undefined,
  });

  const resourceServer = new HonoResourceServer<{ client: TenantClient; user: TenantUser }>({
    resolve: () => ({ services: { tokenService: tokenReader } }),
    realm: REALM,
  });

  const client = new DirectClient({
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirectUri: `${config.appOrigin}/auth/callback`,
    issuer: config.issuer,
    discoveryCache: new MemoryDiscoveryCache(),
  });
  const sessionStore = new DatabaseSessionStore({ db, secrets: config.sessionSecrets });
  // SameSite=Strict is withheld on the cross-site redirect back from the tenant, which the page guards read.
  const cookie = { secure: config.appOrigin.startsWith("https:"), sameSite: "Lax" } as const;
  const authRequestStorage = pendingSignInStorage({
    secrets: config.sessionSecrets,
    secure: cookie.secure,
  });

  const bff = new HonoBff({
    client,
    resourceServer,
    sessionStore,
    authRequestStorage,
    defaultReturnTo: "/",
    forwardedParams: ["prompt"],
    rpInitiatedLogout: true,
    onCallbackError: (c) => c.redirect("/?sign-in=failed"),
    scope: "openid profile email",
    resolveUser: async (tokens, idTokenClaims) => {
      const token = await tokenReader.getToken(tokens.accessToken.expose());
      if (!token?.user) return null;
      return {
        sub: token.user.id,
        username: token.user.username,
        name: string(idTokenClaims?.name) ?? token.user.username,
        permissions: token.user.permissions,
      };
    },
    cookie,
  });

  const reauthenticate = new HonoBff({
    client,
    resourceServer,
    sessionStore,
    authRequestStorage,
    defaultReturnTo: "/settings/notifications",
    scope: "openid profile email",
    extraParams: { max_age: String(FRESH_MFA_SECONDS), acr_values: MFA_ACR },
    cookie,
  }).loginHandler();

  return { bff, resourceServer, reauthenticate };
}
