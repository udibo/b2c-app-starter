import { render, screen } from "@testing-library/react";
import type { RenderResult } from "@testing-library/react";
import type { ComponentType } from "react";
import { createRoutesStub, Outlet } from "react-router";
import type { ErrorResponse, RouterContextProvider } from "react-router";

import type { ShellData } from "../app/routes/shell.tsx";

export const SHELL: ShellData = {
  ended: false,
  name: "Ada Lovelace",
  email: "ada@example.com",
  emailVerified: true,
  canPublish: true,
  supportSession: false,
};

/** The arguments React Router hands a loader or action, for calling one directly. */
export function routeArgs(
  request: Request,
  context: RouterContextProvider,
  params: Record<string, string> = {},
): never {
  const url = new URL(request.url);
  return { request, url, pattern: url.pathname, params, context } as never;
}

/**
 * The error a loader that threw `data(null, { status })` hands its error
 * boundary, for a test's `hydrationData.errors`: `isRouteErrorResponse`
 * accepts it.
 */
export function errorResponse(status: number, data: unknown = null): ErrorResponse {
  const response = { status, statusText: "", internal: false, data };
  return response;
}

/**
 * Renders a signed-in page as React Router would, under the shell's loader
 * data, with the props its generated types give it, already in the document
 * when it returns. `action` answers the page's form posts.
 */
export function renderPage<Props>(
  Page: ComponentType<Props>,
  props: Record<string, unknown>,
  options: {
    path?: string;
    shell?: ShellData;
    action?: () => unknown;
  } = {},
): RenderResult {
  const path = options.path ?? "/notes";
  const shell = options.shell ?? SHELL;
  const Stub = createRoutesStub([
    {
      id: "routes/shell",
      path: "/",
      loader: () => shell,
      Component: Outlet,
      HydrateFallback: () => null,
      children: [
        {
          path: "*",
          Component: () => <Page {...(props as Props & object)} />,
          HydrateFallback: () => null,
          ...(options.action ? { action: options.action } : {}),
        },
      ],
    },
  ]);
  const result = render(
    <Stub initialEntries={[path]} hydrationData={{ loaderData: { "routes/shell": shell } }} />,
  );
  screen.getAllByRole("heading");
  return result;
}

/** Calls `promise` and returns the `Response` it threw, failing when it threw none. */
export async function thrown(promise: unknown): Promise<Response> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }
  throw new Error("expected a thrown response");
}
