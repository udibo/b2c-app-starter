import { useRef, useState } from "react";
import { pageTitle } from "@/brand.ts";
import { useApiClient } from "@/components/api-context.ts";
import { ResourceState } from "@/components/resource-state.tsx";
import { useAfterCommit } from "@/components/use-after-commit.ts";
import { useResource } from "@/components/use-resource.ts";
import {
  Alert,
  Button,
  Field,
  Input,
  Link,
  PageHeader,
  useNotice,
} from "@/components/ui.tsx";
export function NotificationForm({ initialEmail }: { initialEmail: string }) {
  const { callApi } = useApiClient();
  const [email, setEmail] = useState(initialEmail);
  const [pending, setPending] = useState(false);
  const [locked, setLocked] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const afterCommit = useAfterCommit();
  const busy = useRef(false);
  const [notice, setNotice] = useNotice();
  return (
    <>
      <form
        className="flex max-w-sm flex-col items-start gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy.current) return;
          busy.current = true;
          setPending(true);
          setNotice(null);
          setEmailError(null);
          try {
            const result = await callApi("/api/notification-email", {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ email }),
            });
            if (result.status === 400) {
              setEmailError("Enter a valid email address.");
              afterCommit(() => input.current?.focus());
              return;
            }
            if (result.status === 403) setLocked(true);
            setNotice(
              result.status === 200
                ? "Notification email saved."
                : result.status === 403
                ? "Confirm your identity again to save this address."
                : "Could not save your notification email. Please try again.",
            );
          } catch {
            setNotice(
              "Could not save your notification email. Please try again.",
            );
          } finally {
            busy.current = false;
            setPending(false);
          }
        }}
      >
        <Field
          label="Notification email"
          hint="This is separate from your sign-in and recovery email."
          error={emailError}
        >
          {(props) => (
            <Input
              {...props}
              ref={input}
              type="email"
              name="notificationEmail"
              autoComplete="email"
              required
              maxLength={320}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setEmailError(null);
              }}
            />
          )}
        </Field>
        <Button type="submit" variant="outline" pending={pending}>
          {pending ? "Saving…" : "Save notification email"}
        </Button>
        {notice && <Alert>{notice}</Alert>}
        {locked && (
          <Link
            href="/auth/reauthenticate?return_to=%2Fsettings%2Fnotifications"
            reloadDocument
          >
            Confirm your identity
          </Link>
        )}
      </form>
    </>
  );
}
export default function Notifications() {
  const email = useResource<{ email: string | null }>(
    "/api/notification-email",
    "Could not load your notification email.",
  );
  return (
    <>
      <title>{pageTitle("Notifications")}</title>
      <PageHeader
        title="Notifications"
        description="Choose where this app sends you updates."
      />
      {email.status === 403
        ? (
          <>
            <Alert>
              Confirm your identity with two factors before changing this
              address.
            </Alert>
            <p>
              <Link
                href="/auth/reauthenticate?return_to=%2Fsettings%2Fnotifications"
                reloadDocument
              >
                Confirm your identity
              </Link>
            </p>
          </>
        )
        : <ResourceState resource={email} label="Loading notification email" />}
      {email.data && <NotificationForm initialEmail={email.data.email ?? ""} />}
    </>
  );
}
