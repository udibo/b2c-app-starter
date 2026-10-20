import type { ReactNode } from "react";
import { Form } from "react-router";

import { pageTitle } from "../brand.ts";
import { LoadError } from "../components/load-error.tsx";
import { Notice, PageHeader, Panel, SubmitButton, TextField } from "../components/ui.tsx";
import { requestContext } from "../context.ts";
import { refusalCopy } from "../lib/account.ts";
import { callApi, expectOk } from "../lib/api.server.ts";
import { formText } from "../lib/forms.ts";
import type { Route } from "./+types/settings-profile";
import { useShell } from "./shell.tsx";

/** What the preferences form shows after a save. */
export type PreferencesResult = { ok: string } | { error: string; draft: string };

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("Profile") }];
}

export async function loader({
  context,
  request,
}: Route.LoaderArgs): Promise<{ displayName: string; verifyEmail: string }> {
  const { userMetadata } = expectOk(
    request,
    await callApi<{ userMetadata: Record<string, unknown> }>(request, context, "/api/account"),
  );
  const displayName = userMetadata.displayName;
  return {
    displayName: typeof displayName === "string" ? displayName : "",
    verifyEmail: context.get(requestContext).links.verifyEmail,
  };
}

export async function action({ context, request }: Route.ActionArgs): Promise<PreferencesResult> {
  const displayName = formText(await request.formData(), "displayName");
  const answer = await callApi(request, context, "/api/account", {
    method: "PATCH",
    body: { userMetadata: { displayName: displayName || null } },
  });
  if (answer.status === 200) return { ok: "Preferences saved." };
  if (answer.status === 401) expectOk(request, answer);
  return {
    error: refusalCopy(answer.body, "Could not save your preferences. Please try again."),
    draft: displayName,
  };
}

export default function Profile({ loaderData, actionData }: Route.ComponentProps): ReactNode {
  const shell = useShell();
  return (
    <>
      <PageHeader title="Profile" description="Your account details and personal preferences." />
      <Panel label="Your profile">
        <h2 className="text-lg font-semibold break-words">{shell.name}</h2>
        <dl className="space-y-1">
          <dt className="text-sm font-medium">Email address</dt>
          <dd className="break-all text-ink-muted">
            {shell.email ?? "No email address"} ·{" "}
            {shell.emailVerified ? "Verified" : "Not verified"}
          </dd>
        </dl>
        {shell.emailVerified ? null : (
          <p>
            <a
              href={loaderData.verifyEmail}
              className="font-medium text-accent underline underline-offset-2"
            >
              Verify your email
            </a>{" "}
            to start creating notes.
          </p>
        )}
      </Panel>
      <Panel label="Preferences">
        <h2 className="text-lg font-semibold">Preferences</h2>
        <Form method="post" className="max-w-sm space-y-3">
          <TextField
            label="Display name"
            name="displayName"
            hint="The name you prefer to use in this app."
            autoComplete="nickname"
            defaultValue={
              actionData && "draft" in actionData ? actionData.draft : loaderData.displayName
            }
          />
          <SubmitButton variant="outline">Save preferences</SubmitButton>
        </Form>
        {actionData && "ok" in actionData ? <Notice tone="ok">{actionData.ok}</Notice> : null}
        {actionData && "error" in actionData ? (
          <Notice tone="danger">{actionData.error}</Notice>
        ) : null}
      </Panel>
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return <LoadError error={error} />;
}
