/**
 * Everything this app reads from its environment, checked once at startup so a
 * missing value stops the boot instead of failing the first request that
 * needed it. The README says where each value comes from.
 *
 * @module
 */

/** The fewest bytes a `SESSION_SECRET` entry may have. */
export const MIN_SESSION_SECRET_BYTES = 32;

/** The port `pnpm dev` and `pnpm start` listen on when `PORT` is unset. */
export const DEFAULT_PORT = 8008;

/** This app's configuration, read by {@linkcode readConfig}. */
export interface Config {
  /** `APP_ORIGIN`: this app's own origin, the base its callback is registered under. */
  appOrigin: string;
  /** `UDIBO_ISSUER`: your tenant's issuer origin, `https://<tenant-id>.udibo.com`. */
  issuer: string;
  /** `UDIBO_CLIENT_ID`: the confidential application this app signs in as. */
  clientId: string;
  /** `UDIBO_CLIENT_SECRET`: that application's client secret. */
  clientSecret: string;
  /** `DATABASE_URL`: the Postgres this app keeps its own data in. */
  databaseUrl: string;
  /**
   * `SESSION_SECRET`, split on commas: the first entry seals new sessions and
   * every entry is tried on read, which is how a secret rotates.
   */
  sessionSecrets: string[];
  /** `PORT`: where `pnpm dev` and `pnpm start` listen. */
  port: number;
}

function required(env: Readonly<Record<string, string | undefined>>, name: string): string {
  const value = env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is not set. Copy .env.example to .env and fill it in (README.md).`);
  }
  return value;
}

function origin(env: Readonly<Record<string, string | undefined>>, name: string): string {
  const value = required(env, name);
  const url = URL.parse(value);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    throw new Error(`${name} must be an http or https origin, such as https://app.example.com.`);
  }
  if (url.origin !== value.replace(/\/$/, "")) {
    throw new Error(`${name} must be an origin with no path, query or fragment: ${url.origin}.`);
  }
  return url.origin;
}

function sessionSecrets(configured: string): string[] {
  const secrets = configured.split(",").map((secret) => secret.trim());
  if (secrets.some((secret) => secret === "")) {
    throw new Error("SESSION_SECRET is a comma-separated list of secrets with no empty entries.");
  }
  if (secrets.some((secret) => Buffer.byteLength(secret) < MIN_SESSION_SECRET_BYTES)) {
    throw new Error(
      `Each SESSION_SECRET entry needs at least ${MIN_SESSION_SECRET_BYTES} bytes of entropy. The README shows how to generate one.`,
    );
  }
  return secrets;
}

function port(value: string | undefined): number {
  if (value === undefined || value.trim() === "") return DEFAULT_PORT;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
    throw new Error(`PORT must be a port number from 1 to 65535, got ${value}.`);
  }
  return parsed;
}

/**
 * Reads and checks this app's configuration from `env`.
 *
 * @throws Error naming the first variable that is missing or malformed
 */
export function readConfig(env: Readonly<Record<string, string | undefined>>): Config {
  return {
    appOrigin: origin(env, "APP_ORIGIN"),
    issuer: origin(env, "UDIBO_ISSUER"),
    clientId: required(env, "UDIBO_CLIENT_ID"),
    clientSecret: required(env, "UDIBO_CLIENT_SECRET"),
    databaseUrl: required(env, "DATABASE_URL"),
    sessionSecrets: sessionSecrets(required(env, "SESSION_SECRET")),
    port: port(env.PORT),
  };
}
