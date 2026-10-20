import { describe, expect, it, vi } from "vitest";

import { createTenantApi, TenantApiError } from "./tenant-api.ts";

const ISSUER = "https://tenant.example";

function answering(response: () => Response): { urls: string[]; inits: RequestInit[] } {
  const seen = { urls: [] as string[], inits: [] as RequestInit[] };
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init: RequestInit = {}) => {
    seen.urls.push(input instanceof Request ? input.url : input.toString());
    seen.inits.push(init);
    return response();
  });
  return seen;
}

describe("createTenantApi", () => {
  it("reads the profile from UserInfo with the person's own token, and a missing claim as unverified", async () => {
    const seen = answering(() => Response.json({ sub: "u1", name: "Ada", email: "a@x.com" }));
    expect(await createTenantApi(ISSUER).profile("Bearer t")).toEqual({
      sub: "u1",
      name: "Ada",
      email: "a@x.com",
      emailVerified: false,
    });
    expect(seen.urls).toEqual([`${ISSUER}/api/oauth2/userinfo`]);
    expect(seen.inits[0]?.headers).toEqual({ authorization: "Bearer t" });
    answering(() => Response.json({ sub: "u1", email_verified: "true" }));
    expect((await createTenantApi(ISSUER).profile("Bearer t")).emailVerified).toBe(false);
    answering(() => Response.json({ sub: "u1", email_verified: true }));
    expect((await createTenantApi(ISSUER).profile("Bearer t")).emailVerified).toBe(true);
  });

  it("throws on any refused read, even one a write would hand back", async () => {
    for (const status of [400, 401, 404, 409, 500]) {
      answering(() => new Response("{}", { status }));
      await expect(createTenantApi(ISSUER).sessions("Bearer t")).rejects.toThrow(
        new TenantApiError("GET /api/account/sessions", status),
      );
    }
  });

  it("hands a refusal the person caused back with the tenant's reason, and throws on any other", async () => {
    answering(() =>
      Response.json({ reason: "current_session", detail: "That is this login." }, { status: 409 }),
    );
    expect(await createTenantApi(ISSUER).revokeSession("Bearer t", "s 1")).toEqual({
      ok: false,
      refusal: { status: 409, reason: "current_session", detail: "That is this login." },
    });
    answering(() => new Response("<html>slow down</html>", { status: 429 }));
    expect(await createTenantApi(ISSUER).revokeOtherSessions("Bearer t")).toEqual({
      ok: false,
      refusal: {
        status: 429,
        reason: null,
        detail: "POST /api/account/sessions/revoke-others answered 429",
      },
    });
    answering(() => Response.json(["not", "an", "object"], { status: 400 }));
    expect(await createTenantApi(ISSUER).writeAccount("Bearer t", { theme: "dark" })).toMatchObject(
      { ok: false, refusal: { status: 400, reason: null } },
    );
    for (const status of [401, 403, 500]) {
      answering(() => new Response("{}", { status }));
      await expect(
        createTenantApi(ISSUER).disconnectLinkedAccount("Bearer t", "i1"),
      ).rejects.toBeInstanceOf(TenantApiError);
    }
  });

  it("encodes every id it forwards, so a crafted one cannot reach another path", async () => {
    const seen = answering(() => new Response(null, { status: 204 }));
    await createTenantApi(ISSUER).revokeSession("Bearer t", "../linked-accounts/x");
    await createTenantApi(ISSUER).disconnectLinkedAccount("Bearer t", "a/b?c");
    expect(seen.urls).toEqual([
      `${ISSUER}/api/account/sessions/..%2Flinked-accounts%2Fx`,
      `${ISSUER}/api/account/linked-accounts/a%2Fb%3Fc`,
    ]);
  });

  it("answers a write with what the tenant stored", async () => {
    const seen = answering(() => Response.json({ userMetadata: { theme: "dark" } }));
    expect(await createTenantApi(ISSUER).writeAccount("Bearer t", { theme: "dark" })).toEqual({
      ok: true,
      value: { userMetadata: { theme: "dark" } },
    });
    expect(seen.inits[0]).toMatchObject({
      method: "PATCH",
      body: JSON.stringify({ userMetadata: { theme: "dark" } }),
    });
    answering(() => Response.json({ revoked: 2 }));
    expect(await createTenantApi(ISSUER).revokeOtherSessions("Bearer t")).toEqual({
      ok: true,
      value: 2,
    });
  });
});
