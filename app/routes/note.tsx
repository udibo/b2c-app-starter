import type { ReactNode } from "react";
import { data, Form, Link, redirect } from "react-router";
import type {
  ShouldRevalidateFunctionArgs,
  UNSAFE_DataWithResponseInit as DataWithResponseInit,
} from "react-router";

import { pageTitle } from "../brand.ts";
import { LoadError } from "../components/load-error.tsx";
import {
  ConfirmAction,
  Notice,
  PageHeader,
  Panel,
  SubmitButton,
  TextField,
  useFocusFirstInvalid,
} from "../components/ui.tsx";
import { callApi, expectOk } from "../lib/api.server.ts";
import { formText } from "../lib/forms.ts";
import { noteApiPath } from "../lib/notes.ts";
import type { Note } from "../lib/notes.ts";
import type { Route } from "./+types/note";
import { useShell } from "./shell.tsx";

type NoteData = { missing: false; note: Note } | { missing: true };

/** What the page shows after an action; a refused save carries the draft back. */
export type NoteActionResult =
  | { ok: string }
  | { error: string; draft?: { title: string; body: string } }
  | { fieldError: string; draft: { title: string; body: string } };

export function meta({ loaderData }: Route.MetaArgs): Route.MetaDescriptors {
  const title = loaderData?.missing ? "Note not found" : (loaderData?.note.title ?? "Note");
  return [{ title: pageTitle(title) }];
}

export async function loader({
  context,
  params,
  request,
}: Route.LoaderArgs): Promise<DataWithResponseInit<NoteData>> {
  const answer = await callApi<{ note: Note }>(request, context, noteApiPath(params.noteId));
  if (answer.status === 404) return data<NoteData>({ missing: true }, { status: 404 });
  return data<NoteData>({ missing: false, note: expectOk(request, answer).note });
}

async function save(
  request: Request,
  context: Route.ActionArgs["context"],
  noteId: string,
  form: FormData,
): Promise<NoteActionResult> {
  const body = form.get("body");
  const draft = { title: formText(form, "title"), body: typeof body === "string" ? body : "" };
  if (!draft.title) return { fieldError: "Give your note a title.", draft };
  const answer = await callApi(request, context, noteApiPath(noteId), {
    method: "PATCH",
    body: draft,
  });
  if (answer.status === 400) return { fieldError: "Give your note a title.", draft };
  if (answer.status === 403) return { error: "Verify your email before changing a note.", draft };
  if (answer.status === 404) return { error: "This note no longer exists.", draft };
  expectOk(request, answer);
  return { ok: "Changes saved." };
}

export async function action({
  context,
  params,
  request,
}: Route.ActionArgs): Promise<NoteActionResult | Response> {
  const form = await request.formData();
  const intent = formText(form, "intent");
  if (intent === "publish") {
    const answer = await callApi(request, context, noteApiPath(params.noteId, "/publish"), {
      method: "POST",
    });
    if (answer.status === 403) return { error: "You do not have permission to publish this note." };
    if (answer.status === 404) return { error: "This note no longer exists." };
    expectOk(request, answer);
    return { ok: "Note published." };
  }
  if (intent === "delete") {
    const answer = await callApi(request, context, noteApiPath(params.noteId), {
      method: "DELETE",
    });
    if (answer.status === 403) return { error: "Verify your email before deleting a note." };
    if (answer.status !== 404) expectOk(request, answer);
    return redirect("/notes?deleted=1");
  }
  return await save(request, context, params.noteId, form);
}

/**
 * A refused action keeps the page as it was, so a note deleted elsewhere
 * still shows the person's draft beside the reason instead of reloading away.
 */
export function shouldRevalidate({
  actionResult,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs): boolean {
  if (
    typeof actionResult === "object" &&
    actionResult !== null &&
    ("error" in actionResult || "fieldError" in actionResult)
  ) {
    return false;
  }
  return defaultShouldRevalidate;
}

export default function NotePage({ loaderData, actionData }: Route.ComponentProps): ReactNode {
  const shell = useShell();
  const result: NoteActionResult | undefined = actionData;
  const form = useFocusFirstInvalid(result);
  const draft = result && "draft" in result ? result.draft : undefined;
  if (loaderData.missing) {
    return (
      <>
        <PageHeader
          title="Note not found"
          description="It may have been removed, or it may belong to another account."
        />
        {result && "error" in result ? <Notice tone="danger">{result.error}</Notice> : null}
        {draft ? (
          <Panel label="Your unsaved note">
            <label htmlFor="unsaved-note" className="block text-sm font-medium">
              Your unsaved note
            </label>
            <textarea
              id="unsaved-note"
              readOnly
              rows={8}
              value={`${draft.title}\n\n${draft.body}`}
              className="border-control-border block w-full rounded-md border bg-surface px-3 py-2"
            />
          </Panel>
        ) : null}
        <p>
          <Link to="/notes" className="font-medium text-accent underline underline-offset-2">
            Back to notes
          </Link>
        </p>
      </>
    );
  }
  const { note } = loaderData;
  return (
    <>
      <p>
        <Link to="/notes" className="text-sm text-accent underline underline-offset-2">
          All notes
        </Link>
      </p>
      <PageHeader title={note.title} description={note.published ? "Published" : "Draft"} />
      {result && "error" in result ? <Notice tone="danger">{result.error}</Notice> : null}
      {result && "ok" in result ? <Notice tone="ok">{result.ok}</Notice> : null}
      <Panel label="Edit note">
        <Form method="post" ref={form} noValidate className="space-y-4">
          <TextField
            label="Title"
            name="title"
            required
            autoComplete="off"
            defaultValue={draft?.title ?? note.title}
            error={result && "fieldError" in result ? result.fieldError : null}
          />
          <div className="space-y-1">
            <label htmlFor="field-body" className="block text-sm font-medium">
              Note
            </label>
            <textarea
              id="field-body"
              name="body"
              rows={8}
              defaultValue={draft?.body ?? note.body}
              className="border-control-border block w-full rounded-md border bg-surface px-3 py-2 focus-visible:outline-2 focus-visible:outline-accent"
            />
          </div>
          <SubmitButton name="intent" value="save">
            Save changes
          </SubmitButton>
        </Form>
      </Panel>
      {note.published ? null : (
        <Panel label="Publish note">
          <h2 className="font-semibold">Publish this note</h2>
          {shell.canPublish ? (
            <>
              <p className="text-ink-muted">Publish this note when it is ready.</p>
              <Form method="post">
                <SubmitButton name="intent" value="publish">
                  Publish note
                </SubmitButton>
              </Form>
            </>
          ) : (
            <p className="text-ink-muted">Publishing is not available for your account.</p>
          )}
        </Panel>
      )}
      <Panel label="Delete note">
        <h2 className="font-semibold">Delete this note</h2>
        <ConfirmAction
          id="delete"
          label="Delete note"
          title={`Delete ${note.title}?`}
          description="The note and everything in it are removed. This cannot be undone."
          confirmLabel="Delete note"
          fields={{ intent: "delete" }}
        />
      </Panel>
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return <LoadError error={error} />;
}
