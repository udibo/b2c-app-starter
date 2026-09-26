/**
 * The account page. Signed out it offers hosted sign-in and hosted sign-up;
 * signed in it renders what this starter exists to show: what the app knows
 * about the person, the account area it builds from the tenant's account API
 * — metadata, devices, linked accounts — their own notes, the write path the
 * email-verification claim gates, the publish path the entitlement gates, and
 * the short list of hosted pages that are left.
 *
 * @module
 */

import { useEffect, useState } from "react";
import type { AnyParams, RouteProps } from "@udibo/juniper";
import { useOAuth2 } from "@udibo/oauth2/react";

import { pageTitle } from "@/brand.ts";
import {
  Alert,
  Button,
  Code,
  Input,
  Label,
  useAnnounce,
  useNotice,
} from "@/components/ui.tsx";

import type {
  AccountSession,
  LinkedAccount,
  LinkedAccounts,
} from "@/udibo/account-api.ts";
import type { AccountLinks } from "@/udibo/account-links.ts";

/** The tenant-hosted pages this app links to, composed server-side. */
export interface AccountLoaderData {
  accountLinks: AccountLinks;
}

interface MeBody {
  subject: string;
  username: string | null;
  name: string | null;
  email: string | null;
  emailVerified: boolean;
  permissions: string[];
}

interface Note {
  id: string;
  title: string;
  published: boolean;
}

type Bucket = Record<string, unknown>;

async function callApi(
  path: string,
  init?: RequestInit,
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(path, {
    ...init,
    credentials: "include",
    headers: { "x-csrf": "1", ...init?.headers },
  });
  return {
    status: response.status,
    body: await response.json().catch(() => null),
  };
}

const LINK = "font-medium text-accent underline underline-offset-2";

function send(
  path: string,
  method: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  return callApi(path, {
    method,
    ...(body === undefined ? {} : {
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });
}

async function read<T>(path: string): Promise<T | null> {
  const result = await callApi(path);
  return result.status === 200 ? result.body as T : null;
}

function detailOf(body: unknown, fallback: string): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  return typeof detail === "string" ? detail : fallback;
}

function nameIn(bucket: Bucket): string {
  return typeof bucket.displayName === "string" ? bucket.displayName : "";
}

function Identity({ me }: { me: MeBody }) {
  return (
    <section className="space-y-3 rounded-lg border border-border bg-surface-raised p-4">
      <h2 className="text-sm font-semibold tracking-tight">Your account</h2>
      <p className="text-sm text-ink-muted">
        Signed in as <strong>{me.name ?? me.username ?? me.subject}</strong>
        {me.email ? <>· {me.email}</> : null}{" "}
        <Code>{me.emailVerified ? "verified" : "unverified"}</Code>
      </p>
      <p className="text-sm text-ink-muted">
        The name, the address and its verification state come from your tenant's
        UserInfo endpoint — none of them ride an access token. The entitlements
        on this credential are <Code>{JSON.stringify(me.permissions)}</Code>.
      </p>
    </section>
  );
}

function NotificationEmail() {
  const [allowed, setAllowed] = useState(false);
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useNotice();
  useEffect(() => {
    callApi("/api/notification-email").then(({ status, body }) => {
      setAllowed(status === 200);
      if (status === 200) {
        setEmail((body as { email: string | null }).email ?? "");
      }
    }).catch(() =>
      setNotice("Could not load your notification email. Try again.")
    );
  }, []);
  return (
    <section className="space-y-3 rounded-lg border border-border bg-surface-raised p-4">
      <h2 className="text-sm font-semibold tracking-tight">
        Notification email
      </h2>
      <p className="text-sm text-ink-muted">
        This app's contact address is separate from your sign-in and recovery
        email.
      </p>
      {allowed
        ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={async (event) => {
              event.preventDefault();
              if (pending) return;
              setPending(true);
              try {
                const result = await send("/api/notification-email", "PUT", {
                  email,
                });
                if (result.status === 403 || result.status === 401) {
                  setAllowed(
                    false,
                  );
                }
                setNotice(
                  result.status === 200
                    ? "Notification email saved."
                    : detailOf(
                      result.body,
                      "Could not save your notification email.",
                    ),
                );
              } catch {
                setNotice("Could not save your notification email. Try again.");
              } finally {
                setPending(false);
              }
            }}
          >
            <Label htmlFor="notification-email">Email address</Label>{" "}
            <Input
              id="notification-email"
              name="notificationEmail"
              type="email"
              autoComplete="email"
              required
              maxLength={320}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />{" "}
            <Button type="submit" pending={pending}>
              {pending ? "Saving…" : "Save notification email"}
            </Button>
          </form>
        )
        : (
          <p className="text-sm text-ink-muted">
            Confirm your identity with two factors to change this address.{" "}
            <a className={LINK} href="/auth/reauthenticate">Sign in again</a>
          </p>
        )}
      {notice && <Alert>{notice}</Alert>}
    </section>
  );
}

function Preferences(
  { bucket, onSave }: { bucket: Bucket; onSave: (bucket: Bucket) => void },
) {
  const [displayName, setDisplayName] = useState(() => nameIn(bucket));
  return (
    <section className="space-y-3 rounded-lg border border-border bg-surface-raised p-4">
      <h2 className="text-sm font-semibold tracking-tight">Your preferences</h2>
      <p className="text-sm text-ink-muted">
        This is your own metadata on your tenant, read and written with your own
        access token. A patch merges: keys it does not name are left alone.
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          onSave({ displayName: displayName.trim() || null });
        }}
      >
        <Label>
          Display name{" "}
          <Input
            name="displayName"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
          />
        </Label>{" "}
        <Button type="submit">Save</Button>
      </form>
      <p className="text-sm text-ink-muted">
        Stored: <Code>{JSON.stringify(bucket)}</Code>
      </p>
    </section>
  );
}

function Devices(
  { sessions, onRevoke, onRevokeOthers }: {
    sessions: AccountSession[];
    onRevoke: (session: AccountSession) => void;
    onRevokeOthers: () => void;
  },
) {
  return (
    <section className="space-y-3 rounded-lg border border-border bg-surface-raised p-4">
      <h2 className="text-sm font-semibold tracking-tight">
        Where you're signed in
      </h2>
      <p className="text-sm text-ink-muted">
        Every device holding a live login on your tenant. The one this app's
        credential came from is marked, and ending it is sign-out rather than a
        revocation.
      </p>
      <ul className="divide-y divide-border border-y border-border">
        {sessions.map((session) => (
          <li
            className="flex flex-wrap items-center gap-2 py-2 text-sm"
            key={session.id}
          >
            <Code className="max-w-md truncate">
              {session.userAgent ?? "unknown device"}
            </Code>{" "}
            <span className="text-xs text-ink-muted">
              {session.ipAddress ?? "no address"} ·{" "}
              {new Date(session.lastActiveAt).toLocaleString()}
            </span>{" "}
            <span className="ml-auto">
              {session.current
                ? <strong className="text-xs">this device</strong>
                : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => onRevoke(session)}
                  >
                    Sign out
                  </Button>
                )}
            </span>
          </li>
        ))}
      </ul>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={onRevokeOthers}
      >
        Sign out every other device
      </Button>
    </section>
  );
}

function Linked(
  { linked, connectUrl, onDisconnect }: {
    linked: LinkedAccounts;
    connectUrl: string;
    onDisconnect: (identity: LinkedAccount) => void;
  },
) {
  return (
    <section className="space-y-3 rounded-lg border border-border bg-surface-raised p-4">
      <h2 className="text-sm font-semibold tracking-tight">Linked accounts</h2>
      <p className="text-sm text-ink-muted">
        The external accounts you can sign in with. {linked.hasPassword
          ? "You also have a password."
          : "You have no password, so your last linked account cannot be removed."}
      </p>
      <ul className="divide-y divide-border border-y border-border">
        {linked.identities.map((identity) => (
          <li
            className="flex flex-wrap items-center gap-2 py-2 text-sm"
            key={identity.id}
          >
            {identity.displayName} {identity.email ? `· ${identity.email}` : ""}
            {" "}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="ml-auto"
              onClick={() => onDisconnect(identity)}
            >
              Disconnect
            </Button>
          </li>
        ))}
      </ul>
      <p className="text-sm text-ink-muted">
        <a className={LINK} href={connectUrl}>Connect another account</a>{" "}
        — that flow ends at the other provider, so it starts on your tenant.
      </p>
    </section>
  );
}

const WRITE_REFUSED = "You cannot write yet.";

function Notes(
  { notes, refusal, onWrite, onPublish }: {
    notes: Note[];
    refusal: { detail: string; verifyUrl?: string } | null;
    onWrite: (title: string) => void;
    onPublish: (note: Note) => void;
  },
) {
  const [title, setTitle] = useState("");
  return (
    <section className="space-y-3 rounded-lg border border-border bg-surface-raised p-4">
      <h2 className="text-sm font-semibold tracking-tight">Your notes</h2>
      <p className="text-sm text-ink-muted">
        Every note here belongs to your account and nobody else's — the app keys
        its own rows by the <Code>sub</Code> claim.
      </p>
      {refusal && (
        <p className="text-sm text-ink-muted">
          <strong>{WRITE_REFUSED}</strong> {refusal.detail}{" "}
          {refusal.verifyUrl && (
            <a className={LINK} href={refusal.verifyUrl}>Verify your email</a>
          )}
        </p>
      )}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!title.trim()) return;
          onWrite(title.trim());
          setTitle("");
        }}
      >
        <Label>
          New note{" "}
          <Input
            name="title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </Label>{" "}
        <Button type="submit">Write</Button>
      </form>
      <ul className="divide-y divide-border border-y border-border">
        {notes.map((note) => (
          <li
            className="flex flex-wrap items-center gap-2 py-2 text-sm"
            key={note.id}
          >
            {note.title} {note.published ? "(published)" : ""}{" "}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="ml-auto"
              onClick={() => onPublish(note)}
            >
              Publish
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HostedPages({ links }: { links: AccountLinks }) {
  return (
    <section className="space-y-3 rounded-lg border border-border bg-surface-raised p-4">
      <h2 className="text-sm font-semibold tracking-tight">
        Managed on your tenant
      </h2>
      <p className="text-sm text-ink-muted">
        Two links are left, for two different reasons.
      </p>
      <ul className="divide-y divide-border border-y border-border">
        <li className="py-2 text-sm">
          <a className={LINK} href={links.security}>
            Password, two-factor and account linking
          </a>{" "}
          — each of those hands over a credential or ends at another provider,
          so it belongs on your tenant's host and never on this app's.
        </li>
        <li className="py-2 text-sm">
          <a className={LINK} href={links.connectedApps}>
            Connected applications
          </a>{" "}
          — nothing here is a credential; there is simply no endpoint yet that
          revokes a third-party grant for the person who holds it.
        </li>
      </ul>
    </section>
  );
}

export default function Account(
  { loaderData }: RouteProps<AnyParams, AccountLoaderData>,
) {
  const { accountLinks } = loaderData;
  const { isAuthenticated, isLoading, login, logout } = useOAuth2();
  const [me, setMe] = useState<MeBody | null>(null);
  const [bucket, setBucket] = useState<Bucket | null>(null);
  const [sessions, setSessions] = useState<AccountSession[]>([]);
  const [linked, setLinked] = useState<LinkedAccounts | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [refusal, setRefusal] = useState<
    { detail: string; verifyUrl?: string } | null
  >(null);
  const [notice, setNotice] = useNotice();
  const announce = useAnnounce();

  useEffect(() => {
    if (!isAuthenticated) return;
    read<MeBody>("/api/me").then((body) => body && setMe(body));
    read<{ notes: Note[] }>("/api/notes").then((body) =>
      body && setNotes(body.notes)
    );
    read<{ userMetadata: Bucket }>("/api/account").then((body) =>
      body && setBucket(body.userMetadata)
    );
    read<{ sessions: AccountSession[] }>("/api/account/sessions").then((body) =>
      body && setSessions(body.sessions)
    );
    read<LinkedAccounts>("/api/account/linked-accounts").then((body) =>
      body && setLinked(body)
    );
  }, [isAuthenticated]);

  async function reloadSessions() {
    const body = await read<{ sessions: AccountSession[] }>(
      "/api/account/sessions",
    );
    if (body) setSessions(body.sessions);
  }

  if (isLoading || !isAuthenticated) {
    return (
      <>
        <title>{pageTitle("Your account")}</title>
        <p className="text-sm text-ink-muted">
          {isLoading
            ? "Checking whether you are signed in…"
            : "You are not signed in."}
        </p>
        <p className="text-sm text-ink-muted">
          <Button
            type="button"
            disabled={isLoading}
            onClick={() => login()}
          >
            Sign in
          </Button>{" "}
          <a className={LINK} href={accountLinks.signUp}>Create an account</a>
        </p>
      </>
    );
  }

  return (
    <>
      <title>{pageTitle("Your account")}</title>
      <div className="flex justify-end">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => logout()}
        >
          Sign out everywhere
        </Button>
      </div>
      {notice && <Alert>{notice}</Alert>}
      {me && <Identity me={me} />}
      <NotificationEmail />
      {bucket && (
        <Preferences
          bucket={bucket}
          onSave={async (patch) => {
            const result = await send("/api/account", "PATCH", {
              userMetadata: patch,
            });
            if (result.status === 200) {
              setBucket((result.body as { userMetadata: Bucket }).userMetadata);
              setNotice("Saved.");
            } else {
              setNotice(detailOf(result.body, "Could not save that."));
            }
          }}
        />
      )}
      {sessions.length > 0 && (
        <Devices
          sessions={sessions}
          onRevoke={async (session) => {
            const result = await send(
              `/api/account/sessions/${session.id}`,
              "DELETE",
            );
            setNotice(
              result.status === 204
                ? "That device is signed out."
                : detailOf(result.body, "Could not sign that device out."),
            );
            await reloadSessions();
          }}
          onRevokeOthers={async () => {
            const result = await send(
              "/api/account/sessions/revoke-others",
              "POST",
            );
            setNotice(
              result.status === 200
                ? `Signed out ${
                  (result.body as { revoked: number }).revoked
                } other device(s).`
                : detailOf(result.body, "Could not sign the others out."),
            );
            await reloadSessions();
          }}
        />
      )}
      {linked && (
        <Linked
          linked={linked}
          connectUrl={accountLinks.security}
          onDisconnect={async (identity) => {
            const result = await send(
              `/api/account/linked-accounts/${identity.id}`,
              "DELETE",
            );
            setNotice(
              result.status === 204
                ? `${identity.displayName} is disconnected.`
                : detailOf(result.body, "Could not disconnect that account."),
            );
            const body = await read<LinkedAccounts>(
              "/api/account/linked-accounts",
            );
            if (body) setLinked(body);
          }}
        />
      )}
      <Notes
        notes={notes}
        refusal={refusal}
        onWrite={async (title) => {
          const result = await send("/api/notes", "POST", { title });
          if (result.status === 201) {
            setRefusal(null);
            setNotes((current) => [
              ...current,
              (result.body as { note: Note }).note,
            ]);
          } else if (result.status === 403) {
            const refused = result.body as {
              detail: string;
              verifyUrl?: string;
            };
            setRefusal(refused);
            announce(`${WRITE_REFUSED} ${refused.detail}`);
          }
        }}
        onPublish={async (note) => {
          const result = await send(`/api/notes/${note.id}/publish`, "POST");
          const body = result.body as
            | { decidedBy?: string; detail?: string }
            | null;
          setNotice(
            result.status === 200
              ? `Published ${note.title} — decided by ${body?.decidedBy}.`
              : body?.detail ?? `Cannot publish (${result.status}).`,
          );
          if (result.status === 200) {
            setNotes((current) =>
              current.map((entry) =>
                entry.id === note.id ? { ...entry, published: true } : entry
              )
            );
          }
        }}
      />
      <HostedPages links={accountLinks} />
    </>
  );
}
