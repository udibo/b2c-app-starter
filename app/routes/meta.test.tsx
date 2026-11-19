import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub } from "react-router";
import { describe, expect, it } from "vitest";

import { errorResponse } from "../../test/render.tsx";
import { APP_NAME, TAGLINE } from "../brand.ts";
import { ErrorBoundary as RootErrorBoundary } from "../root.tsx";
import { meta as home } from "./home.tsx";
import NotFound, { loader as notFoundLoader, meta as notFound } from "./not-found.tsx";
import { ErrorBoundary as noteBoundary, meta as note } from "./note.tsx";
import { ErrorBoundary as notesBoundary, meta as notes } from "./notes.tsx";
import {
  ErrorBoundary as notificationsBoundary,
  meta as notifications,
} from "./settings-notifications.tsx";
import { ErrorBoundary as profileBoundary, meta as profile } from "./settings-profile.tsx";
import { ErrorBoundary as securityBoundary, meta as security } from "./settings-security.tsx";
import { ErrorBoundary as settingsBoundary, meta as settings } from "./settings.tsx";

const NOT_FOUND = { errors: { root: errorResponse(404) } };

describe("page titles", () => {
  it("names each page, then the product", () => {
    const titles = [notes, notFound, notifications, profile, security, settings].map(
      (pageMeta) => pageMeta()[0],
    );
    expect(titles).toEqual(
      ["Notes", "Page not found", "Notifications", "Profile", "Security", "Settings"].map(
        (page) => ({ title: `${page} · ${APP_NAME}` }),
      ),
    );
    expect(home()).toEqual([{ title: APP_NAME }, { name: "description", content: TAGLINE }]);
  });

  it("names a note page after the note, says when it is missing, and falls back before it loads", () => {
    const args = (loaderData: unknown) => ({ loaderData }) as unknown as Parameters<typeof note>[0];
    expect(note(args({ missing: false, note: { title: "Shopping list" } }))).toEqual([
      { title: `Shopping list · ${APP_NAME}` },
    ]);
    expect(note(args({ missing: true }))).toEqual([{ title: `Note not found · ${APP_NAME}` }]);
    expect(note(args(undefined))).toEqual([{ title: `Note · ${APP_NAME}` }]);
  });

  it("answers an unknown page with a 404", () => {
    expect(() => notFoundLoader()).toThrow(
      expect.objectContaining({ init: expect.objectContaining({ status: 404 }) }),
    );
    expect(NotFound()).toBeNull();
  });
});

describe("the root error boundary", () => {
  it("shows no detail of the error and loads the page again when the person asks to", async () => {
    let loads = 0;
    const Stub = createRoutesStub([
      {
        id: "root",
        path: "/",
        loader: () => {
          loads += 1;
          return null;
        },
        Component: () => <h1>Recovered</h1>,
        ErrorBoundary: RootErrorBoundary as never,
        HydrateFallback: () => null,
      },
    ]);
    const failed = new Error("upstream detail at /srv/app/server/api.ts:12");
    render(<Stub initialEntries={["/"]} hydrationData={{ errors: { root: failed } }} />);
    expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeVisible();
    expect(document.body.textContent).not.toContain("upstream detail");
    await userEvent.setup().click(screen.getByRole("link", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Recovered" })).toBeInTheDocument();
    expect(loads).toBe(1);
  });

  it("says a missing page was not found", async () => {
    const Stub = createRoutesStub([
      {
        id: "root",
        path: "/",
        Component: () => null,
        ErrorBoundary: RootErrorBoundary as never,
        HydrateFallback: () => null,
      },
    ]);
    render(<Stub initialEntries={["/"]} hydrationData={NOT_FOUND} />);
    expect(screen.getByRole("heading", { name: "Page not found" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Go home" })).toHaveAttribute("href", "/");
  });
});

it.each([
  ["note", noteBoundary],
  ["notes", notesBoundary],
  ["notifications", notificationsBoundary],
  ["profile", profileBoundary],
  ["security", securityBoundary],
  ["settings", settingsBoundary],
] as const)("offers recovery from a failed %s route", (_name, Boundary) => {
  const Stub = createRoutesStub([
    {
      id: "root",
      path: "/",
      Component: () => null,
      ErrorBoundary: Boundary as never,
      HydrateFallback: () => null,
    },
  ]);
  render(<Stub initialEntries={["/"]} hydrationData={NOT_FOUND} />);
  expect(screen.getByRole("heading", { name: "Page not found" })).toBeVisible();
  expect(screen.getByRole("link", { name: "Go home" })).toHaveAttribute("href", "/");
});
