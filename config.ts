/**
 * Everything this app needs to know about your Udibo Identity tenant, read once at
 * startup so a missing value fails the boot instead of the first request that
 * needed it. The README documents where each value comes from.
 *
 * @module
 */

function requiredEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) {
    throw new Error(
      `${name} is not set. See the README: point this app at your Udibo ` +
        `tenant before starting it.`,
    );
  }
  return value;
}

function origin(name: string): string {
  return requiredEnv(name).replace(/\/$/, "");
}

/** The tenant's issuer origin, e.g. `https://<tenant-id>.udibo.com`. */
export const UDIBO_ISSUER: string = origin("UDIBO_ISSUER");

/**
 * This app's own origin — the base its `/auth/callback` is registered under,
 * and the base of the post-logout return this app hands the tenant.
 */
export const APP_ORIGIN: string = origin("APP_ORIGIN");

/** The tenant application this app signs in as. */
export const UDIBO_CLIENT_ID: string = requiredEnv("UDIBO_CLIENT_ID");

/** That application's client secret. */
export const UDIBO_CLIENT_SECRET: string = requiredEnv("UDIBO_CLIENT_SECRET");

/**
 * The Postgres database this app stores its own data in. `compose.yaml` runs
 * one locally; apply the schema with `deno task db:migrate` before first start.
 */
export const DATABASE_URL: string = requiredEnv("DATABASE_URL");
