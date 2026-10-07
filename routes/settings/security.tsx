import { useRef, useState } from "react";
import type { AnyParams, RouteProps } from "@udibo/juniper";
import { pageTitle } from "@/brand.ts";
import { problemFor } from "@/api-client.ts";
import { useApiClient } from "@/components/api-context.ts";
import { deviceLabel, lastActive } from "@/components/device-label.ts";
import { focusAfterRemoval } from "@/components/focus-after-removal.ts";
import { ResourceState } from "@/components/resource-state.tsx";
import { useAfterCommit } from "@/components/use-after-commit.ts";
import { useResource } from "@/components/use-resource.ts";
import {
  Alert,
  Badge,
  Button,
  Dialog,
  EmptyState,
  Link,
  PageHeader,
  useNotice,
} from "@/components/ui.tsx";
import type {
  AccountSession,
  LinkedAccount,
  LinkedAccounts,
} from "@/udibo/account-api.ts";
export interface SecurityData {
  security: string;
  connectedApps: string;
}
export function Devices() {
  const sessions = useResource<{ sessions: AccountSession[] }>(
    "/api/account/sessions",
    "Could not load your devices.",
  );
  const { callApi } = useApiClient();
  const [selected, setSelected] = useState<AccountSession | "others" | null>(
    null,
  );
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [notice, setNotice] = useNotice();
  const afterCommit = useAfterCommit();
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  async function revoke(): Promise<void> {
    if (!selected || busy.current) return;
    busy.current = true;
    setPending(true);
    const removedIndex = selected === "others"
      ? -1
      : sessions.data?.sessions.findIndex((session) =>
        session.id === selected.id
      ) ?? -1;
    try {
      const result = await callApi(
        selected === "others"
          ? "/api/account/sessions/revoke-others"
          : `/api/account/sessions/${encodeURIComponent(selected.id)}`,
        { method: selected === "others" ? "POST" : "DELETE" },
      );
      if (result.status === 200 || result.status === 204) {
        setNotice(
          selected === "others"
            ? "Signed out of all other devices."
            : "Device signed out.",
        );
        setSelected(null);
        await sessions.reload();
        afterCommit(() =>
          focusAfterRemoval(list.current, heading.current, removedIndex)
        );
      } else {setNotice(
          problemFor(
            result.body,
            "Could not sign out that device. Please try again.",
          ),
        );}
    } catch {
      setNotice("Could not sign out that device. Please try again.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <section aria-label="Devices" className="flex flex-col gap-4">
      <div className="space-y-1">
        <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold">
          Devices
        </h2>
        <p className="text-base text-ink-muted sm:text-sm">
          Review where you are signed in.
        </p>
      </div>
      <ResourceState resource={sessions} label="Loading devices" />
      {sessions.data && (sessions.data.sessions.length
        ? (
          <ul
            ref={list}
            role="list"
            className="divide-y divide-border border-y border-border"
          >
            {sessions.data.sessions.map((session) => (
              <li
                key={session.id}
                className="flex flex-wrap items-center justify-between gap-3 py-4"
              >
                <div className="min-w-0 space-y-1">
                  <p className="font-medium">
                    {deviceLabel(session.userAgent)}
                  </p>
                  <p className="text-base text-ink-muted sm:text-sm">
                    {lastActive(session.lastActiveAt)}
                    {session.ipAddress ? ` · ${session.ipAddress}` : ""}
                  </p>
                </div>
                {session.current ? <Badge>This device</Badge> : (
                  <Button
                    type="button"
                    variant="outline"
                    aria-label={`Sign out ${deviceLabel(session.userAgent)}`}
                    onClick={() => {
                      setNotice(null);
                      setSelected(session);
                    }}
                  >
                    Sign out
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )
        : (
          <EmptyState
            title="No active devices"
            description="Sign in again to refresh your device list."
          />
        ))}
      {!!sessions.data?.sessions.some((session) => !session.current) && (
        <div>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setNotice(null);
              setSelected("others");
            }}
          >
            Sign out of all other devices
          </Button>
        </div>
      )}
      {notice && !selected && <Alert>{notice}</Alert>}
      <Dialog
        open={selected !== null}
        onClose={() => {
          if (!busy.current) setSelected(null);
        }}
        title={selected === "others"
          ? "Sign out of all other devices?"
          : `Sign out ${deviceLabel(selected?.userAgent ?? null)}?`}
        description={`You will stay signed in on this device. ${
          selected === "others"
            ? "Your other devices"
            : deviceLabel(selected?.userAgent ?? null)
        } will need to sign in again.`}
        actions={
          <Button
            type="button"
            variant="destructive"
            pending={pending}
            onClick={revoke}
          >
            {pending ? "Signing out…" : "Sign out"}
          </Button>
        }
      >
        {notice && <Alert variant="danger">{notice}</Alert>}
      </Dialog>
    </section>
  );
}
export function SignInMethods({ security }: { security: string }) {
  const methods = useResource<LinkedAccounts>(
    "/api/account/linked-accounts",
    "Could not load your sign-in methods.",
  );
  const { callApi } = useApiClient();
  const [selected, setSelected] = useState<LinkedAccount | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [notice, setNotice] = useNotice();
  const afterCommit = useAfterCommit();
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const lastMethod = methods.data && !methods.data.hasPassword &&
    methods.data.identities.length === 1;
  async function disconnect(): Promise<void> {
    if (!selected || busy.current) return;
    busy.current = true;
    setPending(true);
    const removedIndex =
      methods.data?.identities.findIndex((method) =>
        method.id === selected.id
      ) ?? -1;
    try {
      const result = await callApi(
        `/api/account/linked-accounts/${encodeURIComponent(selected.id)}`,
        { method: "DELETE" },
      );
      if (result.status === 204) {
        setNotice("Sign-in method disconnected.");
        setSelected(null);
        await methods.reload();
        afterCommit(() =>
          focusAfterRemoval(list.current, heading.current, removedIndex)
        );
      } else {setNotice(
          problemFor(
            result.body,
            "Could not disconnect this sign-in method. Please try again.",
          ),
        );}
    } catch {
      setNotice("Could not disconnect this sign-in method. Please try again.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <section
      aria-label="Sign-in methods"
      className="flex flex-col gap-4 border-t border-border pt-6"
    >
      <div className="space-y-1">
        <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold">
          Sign-in methods
        </h2>
        <p className="text-base text-ink-muted sm:text-sm">
          Manage the accounts you use to sign in.
        </p>
      </div>
      <ResourceState resource={methods} label="Loading sign-in methods" />
      {methods.data && (
        <>
          {methods.data.hasPassword && (
            <p>
              Password sign-in is available.{" "}
              <Link href={security} reloadDocument>Manage password</Link>
            </p>
          )}
          {methods.data.identities.length
            ? (
              <ul
                ref={list}
                role="list"
                className="divide-y divide-border border-y border-border"
              >
                {methods.data.identities.map((method) => (
                  <li
                    key={method.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="font-medium break-words">
                        {method.displayName || method.provider}
                      </p>
                      <p className="break-all text-base text-ink-muted sm:text-sm">
                        {method.email}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!!lastMethod}
                      aria-label={`Disconnect ${
                        method.displayName || method.provider
                      }`}
                      onClick={() => {
                        setNotice(null);
                        setSelected(method);
                      }}
                    >
                      Disconnect
                    </Button>
                  </li>
                ))}
              </ul>
            )
            : <p className="text-ink-muted">No connected sign-in accounts.</p>}
          {lastMethod && (
            <p className="text-ink-muted">
              Add another sign-in method before disconnecting your last one.
            </p>
          )}
        </>
      )}
      <p>
        <Link href={security} reloadDocument>Add a sign-in method</Link>
      </p>
      {notice && !selected && <Alert>{notice}</Alert>}
      <Dialog
        open={selected !== null}
        onClose={() => {
          if (!busy.current) setSelected(null);
        }}
        title="Disconnect this sign-in method?"
        description="You will need to use a different method next time you sign in."
        actions={
          <Button
            type="button"
            variant="destructive"
            pending={pending}
            onClick={disconnect}
          >
            {pending ? "Disconnecting…" : "Disconnect"}
          </Button>
        }
      >
        {notice && <Alert variant="danger">{notice}</Alert>}
      </Dialog>
    </section>
  );
}
export default function Security(
  { loaderData }: RouteProps<AnyParams, SecurityData>,
) {
  return (
    <>
      <title>{pageTitle("Security")}</title>
      <PageHeader
        title="Security"
        description="Manage sign-in methods and devices with access to your account."
      />
      <section aria-label="Account protection" className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Account protection</h2>
        <p>
          <Link href={loaderData.security} reloadDocument>
            Password and two-factor settings
          </Link>
        </p>
        <p>
          <Link href={loaderData.connectedApps} reloadDocument>
            Connected apps
          </Link>
        </p>
      </section>
      <Devices />
      <SignInMethods security={loaderData.security} />
    </>
  );
}
