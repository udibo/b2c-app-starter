import { render, screen, within } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { describe, expect, it } from "vitest";

import { errorResponse, routeArgs, SHELL, thrown } from "../../test/render.tsx";
import { pageRequest, routeContext, SIGNED_IN, SIGNED_OUT } from "../../test/route-context.ts";
import { APP_NAME, HEADLINE, TAGLINE, SUPPORT_EMAIL } from "../brand.ts";
import Home, { loader as homeLoader, SIGN_UP_HREF } from "./home.tsx";
import Shell, { ErrorBoundary, loader, useShell } from "./shell.tsx";

const ME = {
  subject: "user-1",
  username: "ada",
  name: "Ada Lovelace",
  email: "ada@example.com",
  emailVerified: false,
  permissions: ["notes:publish"],
};

describe("shell loader", () => {
  it("shows the person's profile and whether they may publish, and nothing of the permission list", async () => {
    const { context, calls } = routeContext(() => ({ status: 200, body: ME }));
    const shell = await loader(routeArgs(pageRequest("/notes"), context));
    expect(shell).toEqual({
      ended: false,
      name: "Ada Lovelace",
      email: "ada@example.com",
      emailVerified: false,
      canPublish: true,
      supportSession: false,
    });
    expect(JSON.stringify(shell)).not.toContain("permissions");
    expect(calls.map((call) => call.path)).toEqual(["/api/me"]);
  });

  it("falls back to the username, and says no when the credential cannot publish", async () => {
    const { context } = routeContext(() => ({
      status: 200,
      body: { ...ME, name: null, permissions: [] },
    }));
    expect(await loader(routeArgs(pageRequest("/notes"), context))).toMatchObject({
      name: "ada",
      canPublish: false,
    });
  });

  it("says when someone from support is signed in as the person", async () => {
    const { context } = routeContext(() => ({ status: 200, body: ME }), {
      session: { ...SIGNED_IN, actor: { sub: "operator-1" } },
    });
    expect(await loader(routeArgs(pageRequest("/notes"), context))).toMatchObject({
      supportSession: true,
    });
  });

  it("names a person without a profile name from their session or the account fallback", async () => {
    for (const [user, name] of [
      [{ sub: "u", name: "Session name" }, "Session name"],
      [null, "Your account"],
    ] as const) {
      const { context } = routeContext(
        () => ({ status: 200, body: { ...ME, name: null, username: null } }),
        { session: { isAuthenticated: true, user } },
      );
      expect(await loader(routeArgs(pageRequest("/notes"), context))).toMatchObject({ name });
    }
  });

  it("sends a signed-out visitor to sign in, coming back to the page, and says a dead session ended", async () => {
    const out = routeContext(() => ({ status: 200 }), { session: SIGNED_OUT });
    expect(
      (await thrown(loader(routeArgs(pageRequest("/notes/n1?x=1"), out.context)))).headers.get(
        "location",
      ),
    ).toBe(`/auth/login?return_to=${encodeURIComponent("/notes/n1?x=1")}`);
    const ended = routeContext(() => ({ status: 200 }), {
      session: SIGNED_OUT,
      sessionEnded: true,
    });
    expect(await loader(routeArgs(pageRequest("/notes"), ended.context))).toEqual({ ended: true });
    expect(ended.calls).toEqual([]);
  });
});

it("explains when a child asks for an absent or ended signed-in layout", () => {
  function Child() {
    return <p>{useShell().name}</p>;
  }
  const Stub = createRoutesStub([{ id: "routes/shell", path: "/", Component: Child }]);
  for (const data of [undefined, { ended: true }]) {
    expect(() =>
      renderToStaticMarkup(
        <Stub initialEntries={["/"]} hydrationData={{ loaderData: { "routes/shell": data } }} />,
      ),
    ).toThrow("useShell is for pages inside the signed-in layout.");
  }
});

describe("Shell layout", () => {
  function renderShell(loaderData: unknown, path = "/notes"): void {
    const Stub = createRoutesStub([
      {
        id: "routes/shell",
        path: "/",
        Component: () => <Shell {...({ loaderData } as unknown as Parameters<typeof Shell>[0])} />,
        HydrateFallback: () => null,
        children: [{ path: "notes", Component: () => <h1>Notes page</h1> }],
      },
    ]);
    render(<Stub initialEntries={[path]} />);
  }

  it("names the person, links Notes and Settings, and signs out through this app", async () => {
    renderShell(SHELL);
    expect(screen.getByText(APP_NAME)).toBeVisible();
    const primary = screen.getByRole("navigation", { name: "Primary" });
    expect(within(primary).getByRole("link", { name: "Notes" })).toHaveClass("font-semibold");
    expect(within(primary).getByRole("link", { name: "Settings" })).toHaveClass("hover:bg-canvas");
    expect(within(primary).getByRole("link", { name: "Notes" })).toHaveAttribute("href", "/notes");
    expect(within(primary).getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/settings",
    );
    expect(screen.getByRole("link", { name: "Sign out" })).toHaveAttribute("href", "/auth/logout");
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Notes page" })).toBeInTheDocument();
    expect(screen.queryByText(/Verify your email/)).not.toBeInTheDocument();
  });

  it("asks an unverified person to verify before writing, and links where to review it", async () => {
    renderShell({ ...SHELL, emailVerified: false });
    expect(screen.getByRole("link", { name: "Review your email" }).parentElement).toHaveTextContent(
      "Verify your email before creating a note. Review your email",
    );
    expect(screen.getByRole("link", { name: "Review your email" })).toHaveAttribute(
      "href",
      "/settings",
    );
  });

  it("tells someone from support whose account they are signed in to, and nothing to the person", async () => {
    renderShell({ ...SHELL, supportSession: true });
    expect(
      screen.getByText(/Support session: you are signed in as Ada Lovelace, with their permission/),
    ).toBeVisible();
  });

  it("shows no support notice on the person's own sign-in", async () => {
    renderShell(SHELL);
    expect(screen.queryByText(/Support session/)).not.toBeInTheDocument();
  });

  it("shows a name that carries markup as text", async () => {
    renderShell({ ...SHELL, name: '<img src=x onerror="alert(1)">' });
    expect(screen.getByText('<img src=x onerror="alert(1)">')).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
  });

  it("renders the session-ended page instead of the shell, signing in again back to the same page", async () => {
    renderShell({ ended: true }, "/notes?view=all");
    expect(screen.getByRole("heading", { name: "Your session ended" })).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.queryByRole("navigation", { name: "Primary" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Sign out" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute(
      "href",
      `/auth/login?return_to=${encodeURIComponent("/notes?view=all")}`,
    );
  });

  it("gives a page that answered not found its heading and the skip link's target", async () => {
    const Stub = createRoutesStub([
      {
        id: "routes/shell",
        path: "/",
        Component: () => null,
        ErrorBoundary: ErrorBoundary as never,
      },
    ]);
    render(
      <Stub
        initialEntries={["/"]}
        hydrationData={{ errors: { "routes/shell": errorResponse(404) } }}
      />,
    );
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("main")).toHaveAttribute("id", "main");
  });
});

describe("Home", () => {
  it("says why a sign-in came back without completing", () => {
    const { context } = routeContext(() => ({ status: 200 }), { session: SIGNED_OUT });
    expect(homeLoader(routeArgs(pageRequest("/?sign-in=failed"), context))).toEqual({
      notice: "Sign-in did not complete. Please try again.",
    });
    expect(homeLoader(routeArgs(pageRequest("/"), context)).notice).toBeNull();
  });

  it("sends a visitor with a session, live or ended, on to their notes", async () => {
    const live = routeContext(() => ({ status: 200 }));
    const ended = routeContext(() => ({ status: 200 }), {
      session: SIGNED_OUT,
      sessionEnded: true,
    });
    for (const { context } of [live, ended]) {
      const response = await thrown(
        (async () => homeLoader(routeArgs(pageRequest("/"), context)))(),
      );
      expect(response.headers.get("location")).toBe("/notes");
    }
  });

  it("offers sign-up inside this app's own sign-in, and sign-in, with the notice", async () => {
    const Stub = createRoutesStub([
      {
        path: "/",
        Component: () => (
          <Home
            {...({
              loaderData: { notice: "Sign-in did not complete." },
            } as unknown as Parameters<typeof Home>[0])}
          />
        ),
        HydrateFallback: () => null,
      },
    ]);
    render(<Stub initialEntries={["/"]} />);
    expect(screen.getByRole("link", { name: "Get started" })).toHaveAttribute("href", SIGN_UP_HREF);
    expect(screen.getByRole("link", { name: SUPPORT_EMAIL })).toHaveAttribute(
      "href",
      `mailto:${SUPPORT_EMAIL}`,
    );
    expect(SIGN_UP_HREF).toBe("/auth/login?prompt=create");
    const heading = screen.getByRole("heading", { level: 1, name: HEADLINE });
    expect(heading).toBeVisible();
    expect(heading).toHaveAccessibleName(/\S/);
    expect(heading).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("main").querySelector('svg[aria-hidden="true"]')).toBeVisible();
    expect(screen.getByRole("contentinfo")).toHaveTextContent(`Questions? ${SUPPORT_EMAIL}`);
    expect(screen.getByText(TAGLINE)).toBeVisible();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/auth/login");
    expect(screen.getByText("Sign-in did not complete.")).toBeVisible();
  });
});
