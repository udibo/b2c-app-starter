import { describe, expect, it } from "vitest";

import { FRESH_MFA_SECONDS, hasFreshMfa, MFA_ACR, PHISHING_RESISTANT_ACR } from "./oauth2.ts";

const NOW = 1_800_000_000_000;
const now = NOW / 1000;
const person = (evidence: { authTime?: number; acr?: string }) => ({
  id: "u1",
  permissions: [],
  ...evidence,
});

describe("hasFreshMfa", () => {
  it("accepts a second factor achieved from zero to five minutes ago", () => {
    expect(hasFreshMfa(person({ authTime: now, acr: MFA_ACR }), NOW)).toBe(true);
    expect(hasFreshMfa(person({ authTime: now - FRESH_MFA_SECONDS, acr: MFA_ACR }), NOW)).toBe(
      true,
    );
  });

  it("accepts a fresh two-step sign-in that used a passkey", () => {
    expect(hasFreshMfa(person({ authTime: now, acr: PHISHING_RESISTANT_ACR }), NOW)).toBe(true);
    expect(hasFreshMfa(person({ authTime: now - 301, acr: PHISHING_RESISTANT_ACR }), NOW)).toBe(
      false,
    );
  });

  it.each([
    ["no evidence at all", {}],
    ["a password-only sign-in", { authTime: now, acr: "urn:udibo:acr:pwd" }],
    ["a time with no context", { authTime: now }],
    ["a context with no time", { acr: MFA_ACR }],
    ["a second factor older than five minutes", { authTime: now - 301, acr: MFA_ACR }],
    ["a time in the future", { authTime: now + 60, acr: MFA_ACR }],
    ["a fractional time", { authTime: now - 0.5, acr: MFA_ACR }],
    ["a negative time", { authTime: -1, acr: MFA_ACR }],
  ])("refuses %s", (_, evidence) => {
    expect(hasFreshMfa(person(evidence), NOW)).toBe(false);
  });
});
