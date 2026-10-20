import type { ReactNode } from "react";
import { NavLink, Outlet } from "react-router";

import { pageTitle } from "../brand.ts";
import { LoadError } from "../components/load-error.tsx";
import type { Route } from "./+types/settings";

const SECTIONS = [
  { to: "/settings", label: "Profile" },
  { to: "/settings/notifications", label: "Notifications" },
  { to: "/settings/security", label: "Security" },
];

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("Settings") }];
}

export default function Settings(): ReactNode {
  return (
    <div className="flex flex-col gap-6 md:flex-row">
      <nav aria-label="Settings" className="md:w-44 md:shrink-0">
        <ul className="flex gap-1 overflow-x-auto md:flex-col">
          {SECTIONS.map((section) => (
            <li key={section.to}>
              <NavLink
                end
                to={section.to}
                className={({ isActive }) =>
                  `block rounded-md px-3 py-2 text-sm ${isActive ? "bg-surface font-semibold" : "hover:bg-surface"}`
                }
              >
                {section.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 flex-1 space-y-6">
        <Outlet />
      </div>
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return <LoadError error={error} />;
}
