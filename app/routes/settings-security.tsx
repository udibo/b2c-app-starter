import type { ReactNode } from "react";

import { pageTitle } from "../brand.ts";
import { LoadError } from "../components/load-error.tsx";
import { ConfirmAction, EmptyState, Notice, PageHeader, Panel } from "../components/ui.tsx";
import { requestContext } from "../context.ts";
import { deviceLabel, lastActive, refusalCopy } from "../lib/account.ts";
import { callApi, expectOk } from "../lib/api.server.ts";
import { formText } from "../lib/forms.ts";
import type { Route } from "./+types/settings-security";

/** One device the person is signed in on. */
export interface Device {
  id: string;
  current: boolean;
  lastActiveAt: string;
  ipAddress: string | null;
  userAgent: string | null;
}

/** One external account the person can sign in with. */
export interface SignInMethod {
  id: string;
  provider: string;
  displayName: string;
  email: string | null;
}

/** What the security page shows. */
export interface SecurityData {
  security: string;
  connectedApps: string;
  devices: Device[];
  methods: SignInMethod[];
  hasPassword: boolean;
}

/** What an action on the page answered. */
export type SecurityResult = { ok: string } | { error: string };

const NAMES_NOTHING = /^\.{0,2}$/;

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("Security") }];
}

export async function loader({ context, request }: Route.LoaderArgs): Promise<SecurityData> {
  const [sessions, linked] = await Promise.all([
    callApi<{ sessions: Device[] }>(request, context, "/api/account/sessions"),
    callApi<{ identities: SignInMethod[]; hasPassword: boolean }>(
      request,
      context,
      "/api/account/linked-accounts",
    ),
  ]);
  const { links } = context.get(requestContext);
  const methods = expectOk(request, linked);
  return {
    security: links.security,
    connectedApps: links.connectedApps,
    devices: expectOk(request, sessions).sessions,
    methods: methods.identities,
    hasPassword: methods.hasPassword,
  };
}

export async function action({ context, request }: Route.ActionArgs): Promise<SecurityResult> {
  const form = await request.formData();
  const intent = formText(form, "intent");
  const call =
    intent === "revoke-others"
      ? {
          path: "/api/account/sessions/revoke-others",
          method: "POST",
          ok: "Signed out of all other devices.",
          fallback: "Could not sign out your other devices. Please try again.",
        }
      : intent === "disconnect"
        ? {
            path: `/api/account/linked-accounts/${encodeURIComponent(formText(form, "identityId"))}`,
            method: "DELETE",
            ok: "Sign-in method disconnected.",
            fallback: "Could not disconnect this sign-in method. Please try again.",
          }
        : {
            path: `/api/account/sessions/${encodeURIComponent(formText(form, "sessionId"))}`,
            method: "DELETE",
            ok: "Device signed out.",
            fallback: "Could not sign out that device. Please try again.",
          };
  const id =
    intent === "revoke-others"
      ? null
      : formText(form, intent === "disconnect" ? "identityId" : "sessionId");
  if (id !== null && NAMES_NOTHING.test(id)) return { error: call.fallback };
  const answer = await callApi(request, context, call.path, { method: call.method });
  if (answer.status >= 200 && answer.status < 300) return { ok: call.ok };
  if (answer.status === 401) expectOk(request, answer);
  return { error: refusalCopy(answer.body, call.fallback) };
}

function Devices({ devices }: { devices: Device[] }): ReactNode {
  return (
    <Panel label="Devices">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Devices</h2>
        <p className="text-sm text-ink-muted">Review where you are signed in.</p>
      </div>
      {devices.length === 0 ? (
        <EmptyState
          title="No active devices"
          description="Sign in again to refresh your device list."
        />
      ) : (
        <ul className="divide-y divide-border">
          {devices.map((device) => {
            const label = deviceLabel(device.userAgent);
            return (
              <li
                key={device.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4"
              >
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">{label}</p>
                  <p className="text-sm text-ink-muted">
                    {lastActive(device.lastActiveAt)}
                    {device.ipAddress ? ` · ${device.ipAddress}` : ""}
                  </p>
                </div>
                {device.current ? (
                  <span className="text-sm font-medium text-ink-muted">This device</span>
                ) : (
                  <ConfirmAction
                    id={`revoke-${device.id}`}
                    label="Sign out"
                    title={`Sign out ${label}?`}
                    description={`You will stay signed in on this device. ${label} will need to sign in again.`}
                    confirmLabel="Sign out"
                    fields={{ intent: "revoke-session", sessionId: device.id }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {devices.some((device) => !device.current) ? (
        <ConfirmAction
          id="revoke-others"
          label="Sign out of all other devices"
          title="Sign out of all other devices?"
          description="You will stay signed in on this device. Your other devices will need to sign in again."
          confirmLabel="Sign out"
          fields={{ intent: "revoke-others" }}
        />
      ) : null}
    </Panel>
  );
}

function SignInMethods({
  methods,
  hasPassword,
  security,
}: {
  methods: SignInMethod[];
  hasPassword: boolean;
  security: string;
}): ReactNode {
  const lastMethod = !hasPassword && methods.length === 1;
  return (
    <Panel label="Sign-in methods">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold">Sign-in methods</h2>
        <p className="text-sm text-ink-muted">Manage the accounts you use to sign in.</p>
      </div>
      {hasPassword ? (
        <p>
          Password sign-in is available.{" "}
          <a href={security} className="font-medium text-accent underline underline-offset-2">
            Manage password
          </a>
        </p>
      ) : null}
      {methods.length === 0 ? (
        <p className="text-ink-muted">No connected sign-in accounts.</p>
      ) : (
        <ul className="divide-y divide-border">
          {methods.map((method) => {
            const name = method.displayName || method.provider;
            return (
              <li
                key={method.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4"
              >
                <div className="min-w-0 space-y-1">
                  <p className="font-medium break-words">{name}</p>
                  {method.email ? (
                    <p className="text-sm break-all text-ink-muted">{method.email}</p>
                  ) : null}
                </div>
                {lastMethod ? null : (
                  <ConfirmAction
                    id={`disconnect-${method.id}`}
                    label={`Disconnect ${name}`}
                    title="Disconnect this sign-in method?"
                    description="You will need to use a different method next time you sign in."
                    confirmLabel="Disconnect"
                    fields={{ intent: "disconnect", identityId: method.id }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
      {lastMethod ? (
        <p className="text-ink-muted">
          Add another sign-in method before disconnecting your last one.
        </p>
      ) : null}
      <p>
        <a href={security} className="font-medium text-accent underline underline-offset-2">
          Add a sign-in method
        </a>
      </p>
    </Panel>
  );
}

export default function Security({ loaderData, actionData }: Route.ComponentProps): ReactNode {
  return (
    <>
      <PageHeader
        title="Security"
        description="Manage sign-in methods and devices with access to your account."
      />
      {actionData && "ok" in actionData ? <Notice tone="ok">{actionData.ok}</Notice> : null}
      {actionData && "error" in actionData ? (
        <Notice tone="danger">{actionData.error}</Notice>
      ) : null}
      <Panel label="Account protection">
        <h2 className="text-lg font-semibold">Account protection</h2>
        <p>
          <a
            href={loaderData.security}
            className="font-medium text-accent underline underline-offset-2"
          >
            Password and two-factor settings
          </a>
        </p>
        <p>
          <a
            href={loaderData.connectedApps}
            className="font-medium text-accent underline underline-offset-2"
          >
            Connected apps
          </a>
        </p>
      </Panel>
      <Devices devices={loaderData.devices} />
      <SignInMethods
        methods={loaderData.methods}
        hasPassword={loaderData.hasPassword}
        security={loaderData.security}
      />
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return <LoadError error={error} />;
}
