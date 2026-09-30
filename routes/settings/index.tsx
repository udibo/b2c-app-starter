import { useRef, useState } from "react";
import type { AnyParams, RouteProps } from "@udibo/juniper";
import { pageTitle } from "@/brand.ts";
import { problemFor } from "@/api-client.ts";
import { useAccount } from "@/components/account-context.tsx";
import { useApiClient } from "@/components/api-context.ts";
import { ResourceState } from "@/components/resource-state.tsx";
import { useResource } from "@/components/use-resource.ts";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Field,
  Input,
  Link,
  PageHeader,
  useNotice,
} from "@/components/ui.tsx";
export interface ProfileData {
  verifyEmail: string;
}
export function Preferences({ initialName }: { initialName: string }) {
  const { callApi } = useApiClient();
  const [name, setName] = useState(initialName);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [notice, setNotice] = useNotice();
  return (
    <form
      className="flex max-w-sm flex-col items-start gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy.current) return;
        busy.current = true;
        setPending(true);
        try {
          const result = await callApi("/api/account", {
            method: "PATCH",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              userMetadata: { displayName: name.trim() || null },
            }),
          });
          setNotice(
            result.status === 200 ? "Preferences saved." : problemFor(
              result.body,
              "Could not save your preferences. Please try again.",
            ),
          );
        } catch {
          setNotice("Could not save your preferences. Please try again.");
        } finally {
          busy.current = false;
          setPending(false);
        }
      }}
    >
      <Field
        label="Display name"
        hint="The name you prefer to use in this app."
      >
        {(props) => (
          <Input
            {...props}
            name="displayName"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Button type="submit" variant="outline" pending={pending}>
        {pending ? "Saving…" : "Save preferences"}
      </Button>
      {notice && <Alert>{notice}</Alert>}
    </form>
  );
}
export default function ProfilePage(
  { loaderData }: RouteProps<AnyParams, ProfileData>,
) {
  const account = useAccount();
  const preferences = useResource<{ userMetadata: Record<string, unknown> }>(
    "/api/account",
    "Could not load your preferences.",
  );
  const me = account.data;
  const name = me?.name ?? me?.username ?? "Your account";
  const preferred = preferences.data?.userMetadata.displayName;
  return (
    <>
      <title>{pageTitle("Profile")}</title>
      <PageHeader
        title="Profile"
        description="Your account details and personal preferences."
      />
      <ResourceState resource={account} label="Loading profile" />
      {me && (
        <section aria-label="Your profile" className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <Avatar name={name} />
            <h2 className="min-w-0 break-words text-lg font-semibold">
              {name}
            </h2>
          </div>
          <dl className="flex flex-col gap-2">
            <dt className="font-medium">Email address</dt>
            <dd className="flex flex-wrap items-center gap-3 break-all text-ink-muted">
              {me.email ?? "No email address"}
              <Badge variant={me.emailVerified ? "ok" : "outline"}>
                {me.emailVerified ? "Verified" : "Not verified"}
              </Badge>
            </dd>
          </dl>
          {!me.emailVerified && (
            <p>
              <Link href={loaderData.verifyEmail} reloadDocument>
                Verify your email
              </Link>{" "}
              to start creating notes.
            </p>
          )}
        </section>
      )}
      <section
        aria-label="Preferences"
        className="flex flex-col gap-4 border-t border-border pt-6"
      >
        <h2 className="text-lg font-semibold">Preferences</h2>
        <ResourceState resource={preferences} label="Loading preferences" />
        {preferences.data && (
          <Preferences
            initialName={typeof preferred === "string" ? preferred : ""}
          />
        )}
      </section>
    </>
  );
}
