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

  it("omits optional claims of other types and handles an absent subject", async () => {
    answering(() => Response.json({ name: 7, email: false }));
    expect(await createTenantApi(ISSUER).profile("Bearer t")).toEqual({
      sub: "",
      emailVerified: false,
    });
  });

  it("requests account metadata and linked accounts on their own authenticated endpoints", async () => {
    const api = createTenantApi(ISSUER);
    const metadata = { userMetadata: { theme: "dark" } };
    const linked = { hasPassword: true, identities: [] };
    const account = answering(() => Response.json(metadata));
    expect(await api.readAccount("Bearer t")).toEqual(metadata);
    expect(account.urls).toEqual([`${ISSUER}/api/account`]);
    expect(account.inits).toEqual([{ method: "GET", headers: { authorization: "Bearer t" } }]);
    const methods = answering(() => Response.json(linked));
    expect(await api.linkedAccounts("Bearer t")).toEqual(linked);
    expect(methods.urls).toEqual([`${ISSUER}/api/account/linked-accounts`]);
  });

  it("accepts an empty response to a delete and cancels any unused response body", async () => {
    const api = createTenantApi(ISSUER);
    const cancel = vi.fn<() => void>();
    const seen = answering(() => new Response(new ReadableStream({ cancel })));
    expect(await api.revokeSession("Bearer t", "s1")).toEqual({ ok: true, value: null });
    expect(cancel).toHaveBeenCalledOnce();
    expect(seen.inits[0]?.method).toBe("DELETE");
    const empty = answering(() => new Response(null, { status: 204 }));
    expect(await api.disconnectLinkedAccount("Bearer t", "i1")).toEqual({ ok: true, value: null });
    expect(empty.inits[0]?.method).toBe("DELETE");
  });

  it("throws on any refused read, even one a write would hand back", async () => {
    for (const status of [400, 401, 404, 409, 500]) {
      answering(() => new Response("{}", { status }));
      await expect(createTenantApi(ISSUER).sessions("Bearer t")).rejects.toThrow(
        new TenantApiError("GET /api/account/sessions", status),
      );
    }
  });

  it("retains the upstream status and endpoint in an error even when the response has no body", async () => {
    answering(() => new Response(null, { status: 503 }));
    await expect(createTenantApi(ISSUER).readAccount("Bearer t")).rejects.toMatchObject({
      name: "TenantApiError",
      message: "GET /api/account answered 503",
    });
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
      ).rejects.toMatchObject({
        name: "TenantApiError",
        message: `DELETE /api/account/linked-accounts/i1 answered ${status}`,
      });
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
      headers: { authorization: "Bearer t", "content-type": "application/json" },
      body: JSON.stringify({ userMetadata: { theme: "dark" } }),
    });
    expect(seen.urls).toEqual([`${ISSUER}/api/account`]);
    answering(() => Response.json({ revoked: 2 }));
    expect(await createTenantApi(ISSUER).revokeOtherSessions("Bearer t")).toEqual({
      ok: true,
      value: 2,
    });
  });
});
