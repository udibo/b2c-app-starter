/**
 * Wires this app to a Udibo Identity tenant. Server-only — never imported by the React
 * client bundle, which uses `oauth2/browser-client.ts` instead.
 *
 * Two pieces:
 *
 * 1. **An OAuth2 client + Hono BFF** — a confidential client that resolves the
 *    tenant's endpoints through RFC 8414 discovery
 *    (`{UDIBO_ISSUER}/.well-known/oauth-authorization-server`) and owns the
 *    browser session cookie. Tokens stay server-side — in the `sessions`
 *    table, sealed by `data/session-store.ts` under `SESSION_SECRET`, so a
 *    session survives a restart and every instance on the database honours
 *    the same cookie.
 * 2. **A resource server** — validates the session's access token by RFC 7662
 *    introspection, projecting the response into {@link TenantUser}.
 *
 * What the projection deliberately leaves out is the point of a consumer app:
 * introspection carries the subject, username, permissions and authentication evidence
 * and **nothing about the person's profile** — no name, no email, no
 * verification state, and neither metadata bucket. Those come from UserInfo
 * (`udibo/tenant-api.ts`), one call with the same token, so a route that needs
 * them asks for them rather than reading a field that is not there.
 *
 * `rpInitiatedLogout` is on. A consumer signing out of your app means signing
 * out, not "until the next silent redirect": with it, `/auth/logout` clears
 * this app's session and then sends the browser to the tenant's
 * `end_session_endpoint`, which ends the login session behind it.
 *
 * Two protections stack. The session cookie is `HttpOnly` and `SameSite=Lax`,
 * so a browser does not attach it to a cross-site form post or fetch. That is
 * narrowed from the toolkit's `Strict` on purpose: the landing page and the
 * Notes and Settings guards read the cookie on the navigation coming back from
 * the tenant, and a browser withholds a `Strict` cookie across that whole
 * redirect chain, which would send a person who just signed in to sign in
 * again, forever. Behind it, the toolkit requires an `x-csrf` header on every
 * credentialed request, which covers what `SameSite` does not: a sibling
 * subdomain is the *same site*, so a request from one carries the cookie, and
 * a client that ignores the attribute carries it too. Leave the header on.
 *
 * @module
 */

import { DirectClient, MemoryDiscoveryCache } from "@udibo/oauth2/client";
import { HonoBff } from "@udibo/oauth2/hono/bff";
import { HonoResourceServer } from "@udibo/oauth2/hono/resource-server";
import { IntrospectionTokenReader } from "@udibo/oauth2/server/resource";
import type { Handler } from "hono";

import { REALM } from "@/brand.ts";
import {
  APP_ORIGIN,
  SESSION_SECRETS,
  UDIBO_CLIENT_ID,
  UDIBO_CLIENT_SECRET,
  UDIBO_ISSUER,
} from "@/config.ts";
import { DatabaseSessionStore } from "@/data/session-store.ts";
import { db } from "@/db/mod.ts";

/** The signed-in person as introspection describes them. */
export interface TenantUser {
  id: string;
  username?: string;
  /**
   * The `permissions` claim: what the tenant's roles resolve to for this
   * credential. Scoped to whatever the credential was minted for, so it is an
   * answer about this token rather than about the person.
   */
  permissions: string[];
  authTime?: number;
  acr?: string;
}

/** The OAuth2 client identity on a token, projected from introspection. */
export interface TenantClient {
  id: string;
}

function stringsOf(claim: unknown): string[] {
  return Array.isArray(claim)
    ? claim.filter((entry) => typeof entry === "string")
    : [];
}

function stringOf(claim: unknown): string | undefined {
  return typeof claim === "string" ? claim : undefined;
}

/**
 * Validates access tokens against the tenant's introspection endpoint. One
 * round-trip per request — cache the result, or validate the tenant's JWTs
 * locally against its JWKS, if that cost matters in your deployment.
 */
export const tokenReader: IntrospectionTokenReader<TenantClient, TenantUser> =
  new IntrospectionTokenReader<TenantClient, TenantUser>({
    introspectionEndpoint: `${UDIBO_ISSUER}/api/oauth2/introspect`,
    clientId: UDIBO_CLIENT_ID,
    clientSecret: UDIBO_CLIENT_SECRET,
    getClient: (data) => ({ id: data.client_id ?? "" }),
    getUser: (data) =>
      data.sub
        ? {
          id: data.sub,
          username: stringOf(data.username),
          permissions: stringsOf(data.permissions),
          authTime: typeof data.auth_time === "number"
            ? data.auth_time
            : undefined,
          acr: stringOf(data.acr),
        }
        : undefined,
  });

const oauthClient = new DirectClient({
  clientId: UDIBO_CLIENT_ID,
  clientSecret: UDIBO_CLIENT_SECRET,
  redirectUri: `${APP_ORIGIN}/auth/callback`,
  issuer: UDIBO_ISSUER,
  discoveryCache: new MemoryDiscoveryCache(),
});

export const resourceServer = new HonoResourceServer<TenantClient, TenantUser>({
  resolve: () => ({ services: { tokenService: tokenReader } }),
  realm: REALM,
});

export const bff: HonoBff = new HonoBff({
  client: oauthClient,
  resourceServer,
  sessionStore: new DatabaseSessionStore({ db, secrets: SESSION_SECRETS }),
  defaultReturnTo: "/",
  scope: "openid profile email",
  forwardedParams: ["prompt"],
  rpInitiatedLogout: true,
  resolveUser: async (tokens) => {
    const token = await tokenReader.getToken(tokens.accessToken);
    if (!token?.user) return null;
    return {
      sub: token.user.id,
      username: token.user.username,
      permissions: token.user.permissions,
    };
  },
  cookie: { secure: APP_ORIGIN.startsWith("https:"), sameSite: "Lax" },
});

/** Starts a stronger authorization request using the ordinary callback and its shared state store. */
export const reauthenticate: Handler = new HonoBff({
  client: oauthClient,
  resourceServer,
  sessionStore: bff.sessionStore,
  defaultReturnTo: "/",
  scope: "openid profile email",
  extraParams: { max_age: "300", acr_values: "urn:udibo:acr:mfa" },
  cookie: { secure: APP_ORIGIN.startsWith("https:"), sameSite: "Lax" },
}).loginHandler();
