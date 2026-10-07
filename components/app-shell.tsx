import { NavLink, Outlet, useLocation } from "react-router";
import { useOAuth2 } from "@udibo/oauth2/react";
import { APP_NAME, pageTitle } from "@/brand.ts";
import { AccountContext, type Profile } from "@/components/account-context.tsx";
import { ResourceState } from "@/components/resource-state.tsx";
import { Logo } from "@/components/logo.tsx";
import { SignInLink } from "@/components/sign-in-link.tsx";
import { useResource } from "@/components/use-resource.ts";
import {
  Alert,
  Avatar,
  Link,
  Menu,
  MenuLink,
  PageHeader,
} from "@/components/ui.tsx";
function Navigation({ mobile = false }: { mobile?: boolean }) {
  return (
    <nav
      aria-label={mobile ? "Mobile navigation" : "Primary"}
      className={mobile ? "border-t border-border md:hidden" : "max-md:hidden"}
    >
      <ul role="list" className="flex gap-2">
        {[["/notes", "Notes"], ["/settings", "Settings"]].map((
          [href, label],
        ) => (
          <li key={href} className={mobile ? "flex-1" : ""}>
            <NavLink
              to={href}
              className={({ isActive }) =>
                `flex min-h-11 items-center justify-center rounded-md px-3 py-2 font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                  isActive
                    ? "bg-border/40 text-ink"
                    : "text-ink-muted hover:bg-border/20"
                }`}
            >
              {label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
export function AppShell() {
  const { isAuthenticated, isLoading, user } = useOAuth2();
  const account = useResource<Profile>(
    isAuthenticated ? "/api/me" : null,
    "Could not load your profile.",
  );
  const { pathname } = useLocation();
  const name = account.data?.name ?? account.data?.username ??
    String(user?.name ?? user?.username ?? "Your account");
  if (!isLoading && !isAuthenticated) {
    return (
      <main
        id="main"
        className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-6 py-12"
      >
        <title>{pageTitle("Session ended")}</title>
        <PageHeader
          title="Your session ended"
          description="Sign in to continue where you left off."
        />
        <SignInLink />
      </main>
    );
  }
  return (
    <AccountContext.Provider value={account}>
      <header className="border-b border-border">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 px-6 py-3">
          <NavLink
            to="/notes"
            className="flex min-w-0 items-center gap-2 text-ink no-underline"
          >
            <Logo className="size-6 shrink-0 text-accent" />
            <span className="break-words">{APP_NAME}</span>
          </NavLink>
          <Navigation />
          <Menu
            label={
              <>
                <Avatar name={name} />
                <span className="max-w-36 truncate">{name}</span>
              </>
            }
            aria-label={`${name}, account menu`}
          >
            <MenuLink href="/settings">Settings</MenuLink>
            <a
              href="/auth/logout"
              className="flex min-h-11 items-center rounded px-3 py-2 font-medium hover:bg-border/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
            >
              Sign out
            </a>
          </Menu>
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-6 py-8">
        {pathname !== "/settings" && (
          <ResourceState resource={account} label="Loading your profile" />
        )}
        {account.data && !account.data.emailVerified && (
          <div className="flex flex-col gap-2">
            <Alert>Verify your email before creating a note.</Alert>
            <p>
              <Link href="/settings">Review your email</Link>
            </p>
          </div>
        )}
        <div
          className={pathname.startsWith("/settings")
            ? "flex flex-1 flex-col gap-6 md:flex-row"
            : "min-w-0"}
        >
          {pathname.startsWith("/settings") && (
            <nav
              aria-label="Settings"
              className="overflow-x-auto md:w-44 md:shrink-0"
            >
              <ul role="list" className="flex gap-1 md:flex-col">
                {[["/settings", "Profile"], [
                  "/settings/notifications",
                  "Notifications",
                ], ["/settings/security", "Security"]].map(([href, label]) => (
                  <li key={href}>
                    <NavLink
                      end
                      to={href}
                      className={({ isActive }) =>
                        `flex min-h-11 items-center rounded-md px-3 py-2 font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent ${
                          isActive
                            ? "bg-border/40 text-ink"
                            : "text-ink-muted hover:bg-border/20"
                        }`}
                    >
                      {label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          <main id="main" className="flex min-w-0 flex-1 flex-col gap-6">
            <Outlet />
          </main>
        </div>
      </div>
      <Navigation mobile />
    </AccountContext.Provider>
  );
}
