import { render, screen, within } from "@testing-library/react";
import { createRoutesStub } from "react-router";
import { assert, describe, expect, it } from "vitest";

import { renderPage, routeArgs, SHELL, thrown } from "../../test/render.tsx";
import { formPost, pageRequest, routeContext } from "../../test/route-context.ts";
import Notifications, {
  action as saveNotificationEmail,
  CONFIRM_IDENTITY_HREF,
  loader as notificationsLoader,
} from "./settings-notifications.tsx";
import Profile, {
  action as savePreferences,
  loader as profileLoader,
} from "./settings-profile.tsx";
import Security, {
  action as securityAction,
  loader as securityLoader,
} from "./settings-security.tsx";
import type { SecurityData } from "./settings-security.tsx";
import Settings from "./settings.tsx";

const LINKS = {
  security: "https://tenant.example/security?return_to=x",
  connectedApps: "https://tenant.example/connected-apps?return_to=x",
};

describe("Settings layout", () => {
  it("links to the canonical profile URL when the settings URL ends with a slash", () => {
    const Stub = createRoutesStub([{ path: "/settings", Component: Settings }]);
    render(<Stub initialEntries={["/settings/"]} />);
    expect(screen.getByRole("link", { name: "Profile" })).toHaveAttribute("href", "/settings");
  });

  it("links Profile, Notifications and Security", async () => {
    const Stub = createRoutesStub([
      { path: "/settings", Component: Settings, HydrateFallback: () => null },
    ]);
    render(<Stub initialEntries={["/settings"]} />);
    const nav = screen.getByRole("navigation", { name: "Settings" });
    expect(within(nav).getByRole("link", { name: "Profile" })).toHaveClass("font-semibold");
    for (const name of ["Notifications", "Security"])
      expect(within(nav).getByRole("link", { name })).toHaveClass("hover:bg-surface");
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/settings", "/settings/notifications", "/settings/security"]);
    expect(within(nav).getByRole("link", { name: "Profile" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});

describe("Profile", () => {
  it("reads the display-name preference and the hosted verification page", async () => {
    const { context, calls } = routeContext(() => ({
      status: 200,
      body: { userMetadata: { displayName: "Ada", theme: "dark" } },
    }));
    expect(await profileLoader(routeArgs(pageRequest("/settings"), context))).toEqual({
      displayName: "Ada",
      verifyEmail: `https://tenant.example/profile?return_to=${encodeURIComponent("http://localhost:8008/")}`,
    });
    expect(calls[0]?.path).toBe("/api/account");
    const none = routeContext(() => ({ status: 200, body: { userMetadata: { displayName: 7 } } }));
    expect(await profileLoader(routeArgs(pageRequest("/settings"), none.context))).toMatchObject({
      displayName: "",
    });
  });

  it("keeps a refused display name in the field when the page is rendered again", async () => {
    const { context } = routeContext(() => ({ status: 429, body: { reason: "rate_limited" } }));
    const result = await savePreferences(
      routeArgs(formPost("/settings", { displayName: "Lady Ada" }), context),
    );
    expect(result).toEqual({
      error: "Too many attempts. Please wait and try again.",
      draft: "Lady Ada",
    });
    renderPage(
      Profile,
      {
        loaderData: { displayName: "Ada", verifyEmail: "https://tenant.example/profile" },
        actionData: result,
      },
      { path: "/settings" },
    );
    expect(screen.getByText("Too many attempts. Please wait and try again.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Display name" })).toHaveValue("Lady Ada");
  });

  it("saves only the display name, removing it when blank, and words a refusal", async () => {
    const saved = routeContext(() => ({ status: 200, body: { userMetadata: {} } }));
    expect(
      await savePreferences(
        routeArgs(formPost("/settings", { displayName: " Ada " }), saved.context),
      ),
    ).toEqual({ ok: "Preferences saved." });
    expect(saved.calls[0]).toMatchObject({
      method: "PATCH",
      path: "/api/account",
      body: { userMetadata: { displayName: "Ada" } },
    });
    const cleared = routeContext(() => ({ status: 200, body: { userMetadata: {} } }));
    await savePreferences(routeArgs(formPost("/settings", { displayName: "" }), cleared.context));
    expect(cleared.calls[0]?.body).toEqual({ userMetadata: { displayName: null } });
    for (const [body, error] of [
      [{ reason: "rate_limited" }, "Too many attempts. Please wait and try again."],
      [{ reason: null }, "Could not save your preferences. Please try again."],
    ] as const) {
      const { context } = routeContext(() => ({ status: 429, body }));
      expect(
        await savePreferences(routeArgs(formPost("/settings", { displayName: "Ada" }), context)),
      ).toEqual({ error, draft: "Ada" });
    }
  });

  it("sends an expired preference edit back to sign in", async () => {
    const { context } = routeContext(() => ({ status: 401 }));
    const redirect = await thrown(
      savePreferences(routeArgs(formPost("/settings", { displayName: "Ada" }), context)),
    );
    expect(redirect.headers.get("location")).toBe("/auth/login?return_to=%2Fsettings");
  });

  it("shows the address and its state, and links verification only while it is unverified", async () => {
    const loaderData = { displayName: "Ada", verifyEmail: "https://tenant.example/profile" };
    const view = renderPage(Profile, { loaderData }, { path: "/settings" });
    expect(screen.getByText(/ada@example\.com · Verified/)).toBeVisible();
    expect(screen.queryByRole("link", { name: "Verify your email" })).not.toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Display name" })).toHaveValue("Ada");
    view.unmount();
    renderPage(
      Profile,
      { loaderData, actionData: { ok: "Preferences saved." } },
      { path: "/settings", shell: { ...SHELL, email: null, emailVerified: false } },
    );
    expect(screen.getByText(/No email address · Not verified/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Verify your email" })).toHaveAttribute(
      "href",
      "https://tenant.example/profile",
    );
    expect(screen.getByRole("link", { name: "Verify your email" }).parentElement).toHaveTextContent(
      "Verify your email to start creating notes.",
    );
    expect(screen.getByText("Preferences saved.")).toBeVisible();
  });
});

describe("Notifications", () => {
  it("reads the address behind a fresh second factor, and says when it is locked", async () => {
    const open = routeContext(() => ({ status: 200, body: { email: "me@example.com" } }));
    expect(
      await notificationsLoader(routeArgs(pageRequest("/settings/notifications"), open.context)),
    ).toEqual({
      locked: false,
      email: "me@example.com",
    });
    expect(open.calls[0]?.path).toBe("/api/notification-email");
    const locked = routeContext(() => ({
      status: 403,
      body: { error: "reauthentication_required" },
    }));
    expect(
      await notificationsLoader(routeArgs(pageRequest("/settings/notifications"), locked.context)),
    ).toEqual({ locked: true });
  });

  it("keeps a refused address in the field when the page is rendered again", async () => {
    const { context } = routeContext(() => ({ status: 400, body: {} }));
    const result = await saveNotificationEmail(
      routeArgs(
        formPost("/settings/notifications", { notificationEmail: "not-an-address" }),
        context,
      ),
    );
    expect(result).toEqual({ fieldError: "Enter a valid email address.", draft: "not-an-address" });
    renderPage(
      Notifications,
      { loaderData: { locked: false, email: "me@example.com" }, actionData: result },
      { path: "/settings/notifications" },
    );
    expect(screen.getByRole("textbox", { name: "Notification email" })).toHaveValue(
      "not-an-address",
    );
  });

  it("saves the address it was sent and words each refusal", async () => {
    const post = (email: string) =>
      formPost("/settings/notifications", { notificationEmail: email });
    const saved = routeContext(() => ({ status: 200, body: { email: "me@example.com" } }));
    expect(await saveNotificationEmail(routeArgs(post(" me@example.com "), saved.context))).toEqual(
      {
        ok: "Notification email saved.",
      },
    );
    expect(saved.calls[0]).toMatchObject({
      method: "PUT",
      path: "/api/notification-email",
      body: { email: "me@example.com" },
    });
    for (const [status, result] of [
      [400, { fieldError: "Enter a valid email address.", draft: "x" }],
      [
        403,
        { locked: true, error: "Confirm your identity again to save this address.", draft: "x" },
      ],
    ] as const) {
      const { context } = routeContext(() => ({ status, body: {} }));
      expect(await saveNotificationEmail(routeArgs(post("x"), context))).toEqual(result);
    }
  });

  it("renders the saved confirmation and an empty editable field for a first-time visitor", () => {
    const initial = renderPage(Notifications, { loaderData: { locked: false, email: null } });
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.getByRole("textbox")).not.toHaveAttribute("aria-invalid");
    expect(screen.queryByRole("link", { name: "Confirm your identity" })).not.toBeInTheDocument();
    expect(initial.container.querySelector(".border-ok, .border-danger")).toBeNull();
    initial.unmount();
    renderPage(Notifications, {
      loaderData: { locked: false, email: "me@example.com" },
      actionData: { ok: "Notification email saved." },
    });
    expect(screen.getByText("Notification email saved.")).toHaveClass("border-ok");
    expect(document.querySelector(".border-danger")).toBeNull();
  });

  it("forwards unexpected email save errors to the error boundary", async () => {
    const { context } = routeContext(() => ({ status: 503 }));
    await expect(
      saveNotificationEmail(
        routeArgs(
          formPost("/settings/notifications", { notificationEmail: "me@example.com" }),
          context,
        ),
      ),
    ).rejects.toMatchObject({ init: { status: 503 } });
  });

  it("offers to confirm identity, coming back here, while the address is locked", async () => {
    renderPage(
      Notifications,
      { loaderData: { locked: true } },
      { path: "/settings/notifications" },
    );
    expect(screen.getByText(/Confirm your identity with two factors/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Confirm your identity" })).toHaveAttribute(
      "href",
      "/auth/reauthenticate?return_to=%2Fsettings%2Fnotifications",
    );
    expect(CONFIRM_IDENTITY_HREF).toBe(
      "/auth/reauthenticate?return_to=%2Fsettings%2Fnotifications",
    );
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("edits the address once unlocked, and offers to confirm again when a save is refused", async () => {
    renderPage(
      Notifications,
      {
        loaderData: { locked: false, email: "me@example.com" },
        actionData: { locked: true, error: "Confirm your identity again to save this address." },
      },
      { path: "/settings/notifications" },
    );
    expect(screen.getByRole("textbox", { name: "Notification email" })).toHaveValue(
      "me@example.com",
    );
    expect(
      screen.getByText("This is separate from your sign-in and recovery email."),
    ).toBeVisible();
    expect(screen.getByText("Confirm your identity again to save this address.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Confirm your identity" })).toBeInTheDocument();
  });

  it("marks an invalid address and keeps the lock notice's wording for a refused save", async () => {
    const view = renderPage(
      Notifications,
      {
        loaderData: { locked: false, email: null },
        actionData: { fieldError: "Enter a valid email address." },
      },
      { path: "/settings/notifications" },
    );
    expect(screen.getByRole("textbox", { name: "Notification email" })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    view.unmount();
    renderPage(
      Notifications,
      {
        loaderData: { locked: true },
        actionData: { locked: true, error: "Confirm your identity again to save this address." },
      },
      { path: "/settings/notifications" },
    );
    expect(screen.getByText("Confirm your identity again to save this address.")).toBeVisible();
  });
});

const SECURITY: SecurityData = {
  ...LINKS,
  devices: [
    {
      id: "s1",
      current: true,
      lastActiveAt: new Date().toISOString(),
      ipAddress: "203.0.113.4",
      userAgent: "Mozilla/5.0 (Macintosh) AppleWebKit Chrome/120 Safari/537",
    },
    {
      id: "s 2",
      current: false,
      lastActiveAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
      ipAddress: null,
      userAgent: "Mozilla/5.0 (iPhone) Version/17 Safari/604",
    },
  ],
  methods: [{ id: "i1", provider: "github", displayName: "GitHub", email: "ada@example.com" }],
  hasPassword: true,
};

describe("Security", () => {
  it("lists devices and sign-in methods with the hosted links", async () => {
    const { context, calls } = routeContext((call) =>
      call.path === "/api/account/sessions"
        ? { status: 200, body: { sessions: SECURITY.devices } }
        : { status: 200, body: { identities: SECURITY.methods, hasPassword: true } },
    );
    expect(await securityLoader(routeArgs(pageRequest("/settings/security"), context))).toEqual({
      security: `https://tenant.example/security?return_to=${encodeURIComponent("http://localhost:8008/settings/security")}`,
      connectedApps: `https://tenant.example/connected-apps?return_to=${encodeURIComponent("http://localhost:8008/settings/security")}`,
      devices: SECURITY.devices,
      methods: SECURITY.methods,
      hasPassword: true,
    });
    expect(calls.map((call) => call.path).sort()).toEqual([
      "/api/account/linked-accounts",
      "/api/account/sessions",
    ]);
  });

  it("signs a device out, every other device out, or disconnects a method, each by its own route", async () => {
    for (const [fields, method, path, ok] of [
      [
        { intent: "revoke-session", sessionId: "s 2" },
        "DELETE",
        "/api/account/sessions/s%202",
        "Device signed out.",
      ],
      [
        { intent: "revoke-others" },
        "POST",
        "/api/account/sessions/revoke-others",
        "Signed out of all other devices.",
      ],
      [
        { intent: "disconnect", identityId: "i/1" },
        "DELETE",
        "/api/account/linked-accounts/i%2F1",
        "Sign-in method disconnected.",
      ],
    ] as const) {
      const { context, calls } = routeContext(() => ({ status: 200 }));
      expect(
        await securityAction(routeArgs(formPost("/settings/security", fields), context)),
      ).toEqual({ ok });
      expect(calls[0]).toMatchObject({ method, path });
    }
  });

  it("handles redirects and expired sessions returned by the account API", async () => {
    const post = () => formPost("/settings/security", { intent: "revoke-others" });
    const again = routeContext(() => ({ status: 401 }));
    const redirect = await thrown(securityAction(routeArgs(post(), again.context)));
    expect(redirect.headers.get("location")).toBe("/auth/login?return_to=%2Fsettings%2Fsecurity");
    const multiple = routeContext(() => ({ status: 300 }));
    expect(await securityAction(routeArgs(post(), multiple.context))).toEqual({
      error: "Could not sign out your other devices. Please try again.",
    });
  });

  it("refuses a device or method id that names nothing, without calling the API", async () => {
    for (const fields of [
      { intent: "revoke-session", sessionId: "" },
      { intent: "revoke-session", sessionId: ".." },
      { intent: "disconnect", identityId: "." },
      { intent: "disconnect" },
    ] as Record<string, string>[]) {
      const { context, calls } = routeContext(() => ({ status: 204 }));
      expect(
        await securityAction(routeArgs(formPost("/settings/security", fields), context)),
        JSON.stringify(fields),
      ).toEqual({ error: expect.stringContaining("Please try again.") });
      expect(calls).toEqual([]);
    }
  });

  it("words the refusal the person caused by its reason", async () => {
    for (const [fields, body, error] of [
      [
        { intent: "revoke-session", sessionId: "s1" },
        { reason: "current_session" },
        "Use Sign out to end the session on this device.",
      ],
      [
        { intent: "revoke-others" },
        { reason: "current_session_required" },
        "Sign in again before changing other devices.",
      ],
      [
        { intent: "disconnect", identityId: "i1" },
        { reason: "last_method" },
        "Add another sign-in method before disconnecting this one.",
      ],
      [
        { intent: "disconnect", identityId: "i1" },
        {},
        "Could not disconnect this sign-in method. Please try again.",
      ],
      [{ intent: "revoke-others" }, {}, "Could not sign out your other devices. Please try again."],
      [
        { intent: "revoke-session", sessionId: "s1" },
        {},
        "Could not sign out that device. Please try again.",
      ],
    ] as const) {
      const { context } = routeContext(() => ({ status: 409, body }));
      expect(
        await securityAction(routeArgs(formPost("/settings/security", fields), context)),
      ).toEqual({ error });
    }
  });

  it("marks this device, offers sign-out behind a confirmation for the others, and links the hosted pages", async () => {
    renderPage(Security, { loaderData: SECURITY }, { path: "/settings/security" });
    const devices = screen.getByRole("region", { name: "Devices" });
    expect(within(devices).getByText("Chrome on macOS")).toBeVisible();
    expect(within(devices).getByText("This device")).toBeVisible();
    expect(within(devices).getByText(/203\.0\.113\.4/)).toBeVisible();
    expect(within(devices).getByText("Active 2 hours ago")).toBeVisible();
    expect(within(devices).getByRole("link", { name: "Sign out" })).toHaveAttribute(
      "href",
      "/settings/security?confirm=revoke-s+2",
    );
    expect(
      within(devices).getByRole("link", { name: "Sign out of all other devices" }),
    ).toBeInTheDocument();
    const methods = screen.getByRole("region", { name: "Sign-in methods" });
    expect(
      within(methods).getByRole("link", { name: "Manage password" }).parentElement,
    ).toHaveTextContent("Password sign-in is available. Manage password");
    expect(within(methods).getByRole("link", { name: "Disconnect GitHub" })).toBeInTheDocument();
    expect(within(methods).getByRole("link", { name: "Manage password" })).toHaveAttribute(
      "href",
      LINKS.security,
    );
    expect(screen.getByRole("link", { name: "Connected apps" })).toHaveAttribute(
      "href",
      LINKS.connectedApps,
    );
  });

  it("opens each confirmation with its action and the selected account or device", () => {
    const devices = SECURITY.devices.map((device) =>
      device.current ? device : { ...device, id: "s/2" },
    );
    for (const [id, label, fields, description] of [
      [
        "revoke-s/2",
        "Sign out Safari on iOS?",
        { intent: "revoke-session", sessionId: "s/2" },
        "You will stay signed in on this device. Safari on iOS will need to sign in again.",
      ],
      [
        "revoke-others",
        "Sign out of all other devices?",
        { intent: "revoke-others" },
        "You will stay signed in on this device. Your other devices will need to sign in again.",
      ],
      [
        "disconnect-i1",
        "Disconnect this sign-in method?",
        { intent: "disconnect", identityId: "i1" },
        "You will need to use a different method next time you sign in.",
      ],
    ] as const) {
      const view = renderPage(
        Security,
        { loaderData: { ...SECURITY, devices } },
        { path: `/settings/security?confirm=${encodeURIComponent(id)}` },
      );
      const dialog = screen.getByRole("dialog", { name: label });
      expect(within(dialog).getByRole("heading", { name: label })).toBeVisible();
      const button = within(dialog).getByRole("button");
      expect(button).toHaveAttribute("name", "intent");
      expect(button).toHaveValue(fields.intent);
      const form = button.closest("form");
      assert(form);
      expect(Object.fromEntries(new FormData(form, button))).toEqual(fields);
      expect(dialog).toHaveAccessibleDescription(description);
      view.unmount();
    }
  });

  it("offers no other-device action when only this device is signed in", () => {
    renderPage(Security, {
      loaderData: { ...SECURITY, devices: SECURITY.devices.filter((device) => device.current) },
    });
    expect(
      screen.queryByRole("link", { name: "Sign out of all other devices" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Add another sign-in method before disconnecting your last one."),
    ).not.toBeInTheDocument();
  });

  it("lets a person with no password disconnect either of two external accounts", () => {
    const methods = [
      ...SECURITY.methods,
      { id: "work", displayName: "Work account", provider: "oidc", email: null },
    ];
    renderPage(Security, { loaderData: { ...SECURITY, hasPassword: false, methods } });
    expect(screen.getByRole("link", { name: "Disconnect GitHub" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Disconnect Work account" })).toBeVisible();
    expect(
      screen.queryByText("Add another sign-in method before disconnecting your last one."),
    ).not.toBeInTheDocument();
  });

  it("keeps a person's last way in, and says why", async () => {
    renderPage(
      Security,
      {
        loaderData: { ...SECURITY, devices: [], hasPassword: false },
        actionData: { error: "Add another sign-in method before disconnecting this one." },
      },
      { path: "/settings/security" },
    );
    expect(screen.queryByRole("link", { name: /^Disconnect/ })).not.toBeInTheDocument();
    expect(
      screen.getByText("Add another sign-in method before disconnecting your last one."),
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: "No active devices" })).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Sign out of all other devices" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText("Add another sign-in method before disconnecting this one."),
    ).toBeVisible();
  });

  it("says when no external account is connected", async () => {
    renderPage(
      Security,
      {
        loaderData: { ...SECURITY, methods: [] },
        actionData: { ok: "Sign-in method disconnected." },
      },
      { path: "/settings/security" },
    );
    expect(screen.getByText("No connected sign-in accounts.")).toBeVisible();
    expect(screen.getByText("Sign-in method disconnected.")).toBeVisible();
  });
});
