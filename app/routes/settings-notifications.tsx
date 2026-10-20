import type { ReactNode } from "react";
import { Form } from "react-router";

import { pageTitle } from "../brand.ts";
import { LoadError } from "../components/load-error.tsx";
import {
  Notice,
  PageHeader,
  Panel,
  SubmitButton,
  TextField,
  useFocusFirstInvalid,
} from "../components/ui.tsx";
import { callApi, expectOk } from "../lib/api.server.ts";
import { formText } from "../lib/forms.ts";
import type { Route } from "./+types/settings-notifications";

/** Where confirming identity starts: a fresh two-factor sign-in that comes back here. */
export const CONFIRM_IDENTITY_HREF = `/auth/reauthenticate?return_to=${encodeURIComponent("/settings/notifications")}`;

type NotificationsData = { locked: true } | { locked: false; email: string | null };

/** What the form shows after a save. */
export type NotificationResult =
  | { ok: string }
  | { locked: true; error: string; draft: string }
  | { fieldError: string; draft: string };

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("Notifications") }];
}

export async function loader({ context, request }: Route.LoaderArgs): Promise<NotificationsData> {
  const answer = await callApi<{ email: string | null }>(
    request,
    context,
    "/api/notification-email",
  );
  if (answer.status === 403) return { locked: true };
  return { locked: false, email: expectOk(request, answer).email };
}

export async function action({ context, request }: Route.ActionArgs): Promise<NotificationResult> {
  const email = formText(await request.formData(), "notificationEmail");
  const answer = await callApi(request, context, "/api/notification-email", {
    method: "PUT",
    body: { email },
  });
  if (answer.status === 400) return { fieldError: "Enter a valid email address.", draft: email };
  if (answer.status === 403) {
    return {
      locked: true,
      error: "Confirm your identity again to save this address.",
      draft: email,
    };
  }
  expectOk(request, answer);
  return { ok: "Notification email saved." };
}

function ConfirmIdentity(): ReactNode {
  return (
    <p>
      <a
        href={CONFIRM_IDENTITY_HREF}
        className="font-medium text-accent underline underline-offset-2"
      >
        Confirm your identity
      </a>
    </p>
  );
}

export default function Notifications({ loaderData, actionData }: Route.ComponentProps): ReactNode {
  const result: NotificationResult | undefined = actionData;
  const form = useFocusFirstInvalid(result);
  return (
    <>
      <PageHeader title="Notifications" description="Choose where this app sends you updates." />
      {loaderData.locked ? (
        <>
          <Notice>
            {result && "locked" in result
              ? result.error
              : "Confirm your identity with two factors before changing this address."}
          </Notice>
          <ConfirmIdentity />
        </>
      ) : (
        <Panel label="Notification email">
          <Form method="post" ref={form} className="max-w-sm space-y-3">
            <TextField
              label="Notification email"
              name="notificationEmail"
              type="email"
              autoComplete="email"
              required
              maxLength={320}
              hint="This is separate from your sign-in and recovery email."
              defaultValue={result && "draft" in result ? result.draft : (loaderData.email ?? "")}
              error={result && "fieldError" in result ? result.fieldError : null}
            />
            <SubmitButton variant="outline">Save notification email</SubmitButton>
          </Form>
          {result && "ok" in result ? <Notice tone="ok">{result.ok}</Notice> : null}
          {result && "error" in result ? <Notice tone="danger">{result.error}</Notice> : null}
          {result && "locked" in result ? <ConfirmIdentity /> : null}
        </Panel>
      )}
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return <LoadError error={error} />;
}
