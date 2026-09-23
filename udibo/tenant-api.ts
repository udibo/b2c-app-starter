/**
 * The one tenant-host read this app makes with the signed-in person's own
 * access token: OIDC UserInfo. It lives on `{UDIBO_ISSUER}` — your tenant's
 * own host — answers for the caller and nobody else, and cannot be reached
 * with a machine credential.
 *
 * `POST /api/check` is deliberately **not** here. It answers what a claim
 * cannot — another organization, or a resource-level grant — and a consumer
 * app asks neither: its own question is tenant-wide, which is exactly what the
 * claim on the introspected token already carries. The README says what would
 * change that.
 *
 * @module
 */

import { UDIBO_ISSUER } from "@/config.ts";

/**
 * What UserInfo tells this app about the signed-in person. The identity half
 * of a consumer account: who they are, and whether their address is proven.
 */
export interface TenantProfile {
  sub: string;
  name?: string;
  email?: string;
  /**
   * `true` only when the tenant says so. A missing or non-boolean claim reads
   * as unverified, so a scope this app forgot to request cannot be mistaken
   * for a proven address.
   */
  emailVerified: boolean;
}

/** Raised when a tenant read did not answer as documented. */
export class TenantApiError extends Error {
  constructor(endpoint: string, status: number) {
    super(`${endpoint} answered ${status}`);
    this.name = "TenantApiError";
  }
}

/**
 * The person's profile claims, from the tenant's OIDC UserInfo endpoint, using
 * the caller's own access token. Requires the `profile` and `email` scopes on
 * that token — `oauth2/server.ts` asks for both.
 *
 * This is the only way an application reads the address and its verification
 * state: neither rides an access token, and introspection does not carry them.
 *
 * @throws {TenantApiError} when the tenant does not answer `200`
 */
export async function fetchProfile(
  authorization: string,
): Promise<TenantProfile> {
  const response = await fetch(`${UDIBO_ISSUER}/api/oauth2/userinfo`, {
    headers: { authorization },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new TenantApiError("GET /api/oauth2/userinfo", response.status);
  }
  const claims = await response.json() as Record<string, unknown>;
  return {
    sub: String(claims.sub ?? ""),
    name: typeof claims.name === "string" ? claims.name : undefined,
    email: typeof claims.email === "string" ? claims.email : undefined,
    emailVerified: claims.email_verified === true,
  };
}
