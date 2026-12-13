import type { ReactNode } from "react";
import { Form, Link } from "react-router";

import { pageTitle } from "../brand.ts";
import { LoadError } from "../components/load-error.tsx";
import {
  EmptyState,
  Notice,
  PageHeader,
  Panel,
  SubmitButton,
  TextField,
  useFocusFirstInvalid,
} from "../components/ui.tsx";
import { callApi, expectOk } from "../lib/api.server.ts";
import { formText } from "../lib/forms.ts";
import { notePath } from "../lib/notes.ts";
import type { Note } from "../lib/notes.ts";
import type { Route } from "./+types/notes";

/** What the composer shows after a submit; a refusal carries the typed title back. */
export type NoteCreateResult =
  | { fieldError: string; draft: string }
  | { error: string; draft: string }
  | { ok: string };

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle("Notes") }];
}

export async function loader({
  context,
  request,
}: Route.LoaderArgs): Promise<{ notes: Note[]; deleted: boolean }> {
  const { notes } = expectOk(
    request,
    await callApi<{ notes: Note[] }>(request, context, "/api/notes"),
  );
  return { notes, deleted: new URL(request.url).searchParams.has("deleted") };
}

export async function action({ context, request }: Route.ActionArgs): Promise<NoteCreateResult> {
  const title = formText(await request.formData(), "title");
  if (!title) return { fieldError: "Give your note a title.", draft: title };
  const answer = await callApi(request, context, "/api/notes", {
    method: "POST",
    body: { title },
  });
  if (answer.status === 400) return { fieldError: "Give your note a title.", draft: title };
  if (answer.status === 403) {
    return { error: "Verify your email before creating a note.", draft: title };
  }
  expectOk(request, answer);
  return { ok: "Note created." };
}

export default function Notes({ loaderData, actionData }: Route.ComponentProps): ReactNode {
  const result: NoteCreateResult | undefined = actionData;
  const form = useFocusFirstInvalid(result);
  const created = result && "ok" in result;
  return (
    <>
      <PageHeader title="Notes" description="Capture an idea and make it your own." />
      {loaderData.deleted && !result ? <Notice tone="ok">Note deleted.</Notice> : null}
      <Panel label="New note">
        <Form method="post" ref={form} className="flex flex-wrap items-end gap-4">
          <div className="min-w-0 basis-full sm:flex-1">
            <TextField
              key={created ? loaderData.notes.length : "draft"}
              label="Note title"
              name="title"
              required
              autoComplete="off"
              defaultValue={result && "draft" in result ? result.draft : undefined}
              error={result && "fieldError" in result ? result.fieldError : null}
            />
          </div>
          <SubmitButton>Create note</SubmitButton>
        </Form>
        {result && "error" in result ? <Notice tone="danger">{result.error}</Notice> : null}
        {result && "ok" in result ? <Notice tone="ok">{result.ok}</Notice> : null}
      </Panel>
      {loaderData.notes.length === 0 ? (
        <EmptyState
          title="No notes yet"
          description="Give your first idea a title to get started."
        />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface shadow-xs">
          {loaderData.notes.map((note) => (
            <li key={note.id} className="flex items-center justify-between gap-4 p-4">
              <Link
                to={notePath(note.id)}
                className="min-w-0 font-medium break-words hover:underline"
              >
                {note.title}
              </Link>
              <span className="shrink-0 rounded-full bg-canvas px-3 py-1 text-xs font-medium text-ink-muted">
                {note.published ? "Published" : "Draft"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps): ReactNode {
  return <LoadError error={error} />;
}
