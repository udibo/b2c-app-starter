/**
 * The tenant-hosted pages this app still sends people to, composed
 * server-side so the UI only renders links.
 *
 * The list is short on purpose. Everything the tenant's account API answers —
 * the person's metadata, their login sessions, their linked accounts — this
 * app renders in its own screens through `udibo/account-api.ts`. What is left
 * is what an application must not do itself:
 *
 * - **A credential flow.** Changing a password, enrolling or removing a second
 *   factor, and starting a link to an external account all end with a secret
 *   or an identity provider's redirect, and hosted sign-in exists so that
 *   never happens on your origin.
 * - **A flow with no account-API equivalent.** Third-party consent lives on
 *   `/connected-apps`, and resending a verification email lives on `/profile`;
 *   neither has a caller-relative endpoint yet.
 *
 * All three carry `return_to`, this app's origin, and the account pages honour
 * it: their header offers it as the way back. A value the
 * tenant has no registration for is dropped rather than followed, and the
 * header falls back to the tenant's own registered application.
 *
 * Sign-up is the one entry here that is **not** a hosted link: it starts this
 * app's own authorization request with `prompt=create`, and the authorization
 * endpoint is what resolves that to the tenant's sign-up page. The account it
 * creates therefore finishes the flow it started from and lands back here with
 * a credential, instead of leaving the grant and re-entering it.
 *
 * @module
 */

import { APP_ORIGIN, UDIBO_ISSUER } from "@/config.ts";

/** The hosted pages, absolute, for the tenant this app is pinned to. */
export interface AccountLinks {
  /** Start the authorization-code flow at sign-up rather than sign-in. */
  signUp: string;
  /**
   * Password, second factor, and connecting another external account. The
   * three flows a consumer app links out to rather than builds.
   */
  security: string;
  /** Which applications the person has granted access to. */
  connectedApps: string;
  /**
   * Where the person resends the verification email this app's write gate is
   * waiting on. The page also edits metadata; this app does that itself.
   */
  verifyEmail: string;
}

function hosted(path: string, returnPath = "/"): string {
  return `${UDIBO_ISSUER}${path}?return_to=${
    encodeURIComponent(`${APP_ORIGIN}${returnPath}`)
  }`;
}

/** Composes {@linkcode AccountLinks} for `UDIBO_ISSUER`. */
export function accountLinks(): AccountLinks {
  return {
    signUp: `${APP_ORIGIN}/auth/login?prompt=create`,
    security: hosted("/security", "/settings/security"),
    connectedApps: hosted("/connected-apps", "/settings/security"),
    verifyEmail: hosted("/profile"),
  };
}
