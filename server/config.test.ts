import { describe, expect, it } from "vitest";

import { DEFAULT_PORT, readConfig } from "./config.ts";

const SECRET = "a".repeat(32);

const COMPLETE = {
  APP_ORIGIN: "https://app.example.com",
  UDIBO_ISSUER: "https://tenant.udibo.com",
  UDIBO_CLIENT_ID: "client",
  UDIBO_CLIENT_SECRET: "secret",
  DATABASE_URL: "postgres://localhost/b2c_app",
  SESSION_SECRET: SECRET,
};

describe("readConfig", () => {
  it("reads every documented value", () => {
    expect(readConfig(COMPLETE)).toEqual({
      appOrigin: "https://app.example.com",
      issuer: "https://tenant.udibo.com",
      clientId: "client",
      clientSecret: "secret",
      databaseUrl: "postgres://localhost/b2c_app",
      sessionSecrets: [SECRET],
      port: DEFAULT_PORT,
    });
  });

  it.each([
    "APP_ORIGIN",
    "UDIBO_ISSUER",
    "UDIBO_CLIENT_ID",
    "UDIBO_CLIENT_SECRET",
    "DATABASE_URL",
    "SESSION_SECRET",
  ])("stops the boot and names %s when it is missing", (name) => {
    expect(() => readConfig({ ...COMPLETE, [name]: undefined })).toThrow(`${name} is not set`);
    expect(() => readConfig({ ...COMPLETE, [name]: "  " })).toThrow(`${name} is not set`);
  });

  it("drops a trailing slash from an origin and refuses one with a path", () => {
    expect(readConfig({ ...COMPLETE, APP_ORIGIN: "https://app.example.com/" }).appOrigin).toBe(
      "https://app.example.com",
    );
    expect(() => readConfig({ ...COMPLETE, APP_ORIGIN: "https://app.example.com/app" })).toThrow(
      "APP_ORIGIN must be an origin",
    );
    expect(() => readConfig({ ...COMPLETE, UDIBO_ISSUER: "tenant.udibo.com" })).toThrow(
      "UDIBO_ISSUER must be an http or https origin",
    );
    expect(() => readConfig({ ...COMPLETE, UDIBO_ISSUER: "ftp://tenant.udibo.com" })).toThrow(
      "UDIBO_ISSUER must be an http or https origin",
    );
  });

  it("splits SESSION_SECRET on commas, first entry first, for rotation", () => {
    const next = "b".repeat(40);
    expect(
      readConfig({ ...COMPLETE, SESSION_SECRET: `${next}, ${SECRET}` }).sessionSecrets,
    ).toEqual([next, SECRET]);
  });

  it("refuses a 31-byte session secret, an empty entry, and counts bytes rather than characters", () => {
    expect(() => readConfig({ ...COMPLETE, SESSION_SECRET: "a".repeat(31) })).toThrow("32 bytes");
    expect(readConfig({ ...COMPLETE, SESSION_SECRET: "a".repeat(32) }).sessionSecrets).toHaveLength(
      1,
    );
    expect(() => readConfig({ ...COMPLETE, SESSION_SECRET: `${SECRET},` })).toThrow(
      "no empty entries",
    );
    expect(readConfig({ ...COMPLETE, SESSION_SECRET: "é".repeat(16) }).sessionSecrets).toHaveLength(
      1,
    );
  });

  it("reads PORT and refuses one that is not a port", () => {
    expect(readConfig({ ...COMPLETE, PORT: "9000" }).port).toBe(9000);
    for (const port of ["0", "65536", "80a", "1.5"]) {
      expect(() => readConfig({ ...COMPLETE, PORT: port })).toThrow("PORT");
    }
  });
});
