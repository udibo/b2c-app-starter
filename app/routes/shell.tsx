import type { ReactNode } from "react";
import { NavLink, Outlet, useLocation, useRouteLoaderData } from "react-router";

import { LoadError } from "../components/load-error.tsx";
import { Logo } from "../components/logo.tsx";
import { Notice, PendingIndicator } from "../components/ui.tsx";
import { requestContext } from "../context.ts";
import { callApi, expectOk, signInRedirect } from "../lib/api.server.ts";
import type { Route } from "./+types/shell";

/** What every signed-in page can read about the person: display fields only. */
export interface ShellData {
  ended: false;
  name: string;
  email: string | null;
  emailVerified: boolean;
  /** Whether the person's current credential may publish; the API decides again on every publish. */
  canPublish: boolean;
  /** Whether someone from support is signed in as the person, rather than the person. */
  supportSession: boolean;
}

interface Me {
  username: string | null;
  name: string | null;
  email: string | null;
  emailVerified: boolean;
  permissions: string[];
}

/** The signed-in layout's loader data, for its child pages. */
export function useShell(): ShellData {
  const data = useRouteLoaderData<ShellData | { ended: true }>("routes/shell");
  if (!data || data.ended) throw new Error("useShell is for pages inside the signed-in layout.");
  return data;
}

export async function loader({
  context,
  request,
}: Route.LoaderArgs): Promise<ShellData | { ended: true }> {
  const { session, sessionEnded } = context.get(requestContext);
  if (!session.isAuthenticated) {
    if (sessionEnded) return { ended: true };
    throw signInRedirect(request);
  }
  const me = expectOk(request, await callApi<Me>(request, context, "/api/me"));
  return {
    ended: false,
    name: me.name ?? me.username ?? session.user?.name ?? "Your account",
    email: me.email,
    emailVerified: me.emailVerified,
    canPublish: me.permissions.includes("notes:publish"),
    supportSession: session.actor !== undefined,
  };
}

function SessionEnded(): ReactNode {
  const { pathname, search } = useLocation();
  return (
    <main id="main" className="mx-auto flex max-w-xl flex-col gap-4 px-6 py-16">
      <Logo />
      <h1 className="text-2xl font-semibold">Your session ended</h1>
      <p className="text-ink-muted">Sign in to continue where you left off.</p>
      <p>
        <a
          href={`/auth/login?return_to=${encodeURIComponent(`${pathname}${search}`)}`}
          className="font-medium text-accent underline underline-offset-2"
        >
          Sign in again
        </a>
      </p>
    </main>
  );
}

const NAV = [
  { to: "/notes", label: "Notes" },
  { to: "/settings", label: "Settings" },
];

export default function Shell({ loaderData }: Route.ComponentProps): ReactNode {
  if (loaderData.ended) return <SessionEnded />;
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-3 px-6 py-3">
          <a href="/notes">
            <Logo />
          </a>
          <nav aria-label="Primary">
            <ul className="flex gap-1">
              {NAV.map((item) => (
                <li key={item.to}>
                  <NavLink
                    to={item.to}
                    className={({ isActive }) =>
                      `block rounded-md px-3 py-2 text-sm ${isActive ? "bg-accent/10 font-semibold text-accent" : "hover:bg-canvas"}`
                    }
                  >
                    {item.label}
                  </NavLink>
                </li>
              ))}
            </ul>
          </nav>
          <div className="flex items-center gap-3 text-sm">
            <span className="max-w-48 truncate font-medium">{loaderData.name}</span>
            <a href="/auth/logout" className="text-accent underline underline-offset-2">
              Sign out
            </a>
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-4xl flex-1 space-y-6 px-6 py-8">
        <PendingIndicator />
        {loaderData.supportSession ? (
          <Notice>
            Support session: you are signed in as {loaderData.name}, with their permission. It ends
            when your support session does.
          </Notice>
        ) : null}
        {loaderData.emailVerified ? null : (
          <Notice>
            Verify your email before creating a note.{" "}
            <a href="/settings" className="font-medium text-accent underline underline-offset-2">
              Review your email
            </a>
          </Notice>
        )}
        <Outlet />
      </main>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return (
    <main id="main" className="mx-auto max-w-2xl p-8">
      <LoadError error={error} />
    </main>
  );
}
