import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { AnyParams, RouteProps } from "@udibo/juniper";
import { pageTitle } from "@/brand.ts";
import { useAccount } from "@/components/account-context.tsx";
import { useApiClient } from "@/components/api-context.ts";
import type { Note } from "@/components/note.ts";
import { ResourceState } from "@/components/resource-state.tsx";
import { SignInLink } from "@/components/sign-in-link.tsx";
import { useAfterCommit } from "@/components/use-after-commit.ts";
import { useResource } from "@/components/use-resource.ts";
import {
  Alert,
  Badge,
  Breadcrumb,
  Button,
  Dialog,
  Field,
  Input,
  Link,
  PageHeader,
  Textarea,
  useNotice,
} from "@/components/ui.tsx";

function NoteEditor(
  { note, locked, onSaving, onSaved }: {
    note: Note;
    locked: boolean;
    onSaving: () => void;
    onSaved: () => Promise<void>;
  },
) {
  const { callApi } = useApiClient();
  const [title, setTitle] = useState(note.title);
  const [body, setBody] = useState(note.body);
  const [titleError, setTitleError] = useState<string | null>(null);
  const [problem, setProblem] = useNotice();
  const [sessionEnded, setSessionEnded] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const titleInput = useRef<HTMLInputElement>(null);
  const afterCommit = useAfterCommit();
  async function save(): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    onSaving();
    setProblem(null);
    setTitleError(null);
    setSessionEnded(false);
    try {
      const result = await callApi(
        `/api/notes/${encodeURIComponent(note.id)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title, body }),
        },
      );
      if (result.status === 200) {
        await onSaved();
      } else if (result.status === 400) {
        setTitleError("Give your note a title.");
        afterCommit(() => titleInput.current?.focus());
      } else {
        setSessionEnded(result.status === 401);
        setProblem(
          result.status === 403
            ? "Verify your email before changing a note."
            : result.status === 401
            ? "Your session ended. Sign in to save your changes."
            : result.status === 404
            ? "This note no longer exists."
            : "Could not save your changes. Please try again.",
        );
      }
    } catch {
      setProblem("Could not save your changes. Please try again.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <section aria-label="Edit note" className="flex max-w-prose flex-col gap-4">
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <Field label="Title" error={titleError}>
          {(control) => (
            <Input
              {...control}
              ref={titleInput}
              name="title"
              required
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                setTitleError(null);
              }}
            />
          )}
        </Field>
        <Field label="Note">
          {(control) => (
            <Textarea
              {...control}
              name="body"
              rows={8}
              value={body}
              onChange={(event) => setBody(event.target.value)}
            />
          )}
        </Field>
        <div>
          <Button type="submit" pending={pending} disabled={locked}>
            {pending ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </form>
      {problem && (
        <Alert variant="danger">
          <p>
            {problem}
            {sessionEnded && (
              <>
                {" "}
                <SignInLink className="font-medium underline underline-offset-2" />
              </>
            )}
          </p>
        </Alert>
      )}
    </section>
  );
}

function DeleteNote({ note, locked }: { note: Note; locked: boolean }) {
  const { callApi } = useApiClient();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [notice, setNotice] = useNotice();
  async function remove(): Promise<void> {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setNotice(null);
    try {
      const result = await callApi(
        `/api/notes/${encodeURIComponent(note.id)}`,
        { method: "DELETE" },
      );
      if (result.status === 204 || result.status === 404) {
        navigate("/notes?deleted=1");
        return;
      }
      setNotice(
        result.status === 403
          ? "Verify your email before deleting a note."
          : result.status === 401
          ? "Your session ended. Sign in again to delete this note."
          : "Could not delete your note. Please try again.",
      );
    } catch {
      setNotice("Could not delete your note. Please try again.");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  return (
    <section aria-label="Delete note" className="flex flex-col items-start">
      <Button
        type="button"
        variant="outline"
        disabled={locked}
        onClick={() => {
          setNotice(null);
          setConfirming(true);
        }}
      >
        Delete note
      </Button>
      <Dialog
        open={confirming}
        onClose={() => {
          if (!busy.current) {
            setConfirming(false);
          }
        }}
        title={`Delete ${note.title}?`}
        description="The note and everything in it are removed. This cannot be undone."
        actions={
          <Button
            type="button"
            variant="destructive"
            pending={pending}
            onClick={remove}
          >
            {pending ? "Deleting…" : "Delete note"}
          </Button>
        }
      >
        {notice && <Alert variant="danger">{notice}</Alert>}
      </Dialog>
    </section>
  );
}

export function NoteDetailView({ noteId }: { noteId: string }) {
  const note = useResource<{ note: Note }>(
    `/api/notes/${encodeURIComponent(noteId)}`,
    "Could not load this note.",
  );
  const account = useAccount();
  const { send } = useApiClient();
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const [notice, setNotice] = useNotice();
  const outcome = useRef<HTMLDivElement>(null);
  const afterCommit = useAfterCommit();
  const heading = useRef<HTMLDivElement>(null);
  const canPublish = account.data?.permissions.includes("notes:publish") ??
    false;
  const unverified = account.data?.emailVerified === false;
  const missing = note.status === 404;
  const [lastLoaded, setLastLoaded] = useState<Note | null>(null);
  useEffect(() => {
    if (note.data) setLastLoaded(note.data.note);
  }, [note.data]);
  const current = missing ? null : note.data?.note ?? lastLoaded;
  const title = current?.title ?? (missing ? "Note not found" : "Note");
  const titleFocused = useRef(false);
  const opened = note.data !== null;
  useEffect(() => {
    if (!opened || titleFocused.current) return;
    const h1 = heading.current?.querySelector("h1");
    if (h1) {
      titleFocused.current = true;
      h1.tabIndex = -1;
      h1.focus();
    }
  }, [opened]);
  return (
    <>
      <title>{pageTitle(title)}</title>
      <Breadcrumb
        items={[{ label: "Notes", href: "/notes" }, { label: title }]}
      />
      <div ref={heading}>
        <PageHeader
          title={title}
          description={missing
            ? "It may have been removed, or it may belong to another account."
            : undefined}
          actions={current && (
            <Badge variant={current.published ? "ok" : "outline"}>
              {current.published ? "Published" : "Draft"}
            </Badge>
          )}
        />
      </div>
      {missing
        ? (
          <p>
            <Link href="/notes">Back to notes</Link>
          </p>
        )
        : <ResourceState resource={note} label="Loading note" />}
      {current && (
        <>
          <NoteEditor
            note={current}
            locked={unverified}
            onSaving={() => setNotice(null)}
            onSaved={async () => {
              setNotice("Changes saved.");
              await note.reload();
              afterCommit(() => outcome.current?.focus());
            }}
          />
          {!current.published && (
            <section
              aria-label="Publish note"
              className="flex flex-col items-start gap-3"
            >
              <p className="text-ink-muted">
                Publish this note when it is ready.
              </p>
              <Button
                type="button"
                pending={pending}
                disabled={!canPublish}
                onClick={async () => {
                  if (busy.current) return;
                  busy.current = true;
                  setPending(true);
                  try {
                    const result = await send(
                      `/api/notes/${encodeURIComponent(noteId)}/publish`,
                      {},
                    );
                    if (result.status === 200) {
                      setNotice("Note published.");
                      await note.reload();
                      afterCommit(() => outcome.current?.focus());
                    } else {setNotice(
                        result.status === 403
                          ? "You do not have permission to publish this note."
                          : "Could not publish your note. Please try again.",
                      );}
                  } catch {
                    setNotice("Could not publish your note. Please try again.");
                  } finally {
                    busy.current = false;
                    setPending(false);
                  }
                }}
              >
                {pending ? "Publishing…" : "Publish note"}
              </Button>
              {account.data && !canPublish && (
                <p className="text-base text-ink-muted sm:text-sm">
                  Publishing is not available for your account.
                </p>
              )}
            </section>
          )}
          <DeleteNote note={current} locked={unverified} />
        </>
      )}
      {notice && (
        <div ref={outcome} tabIndex={-1}>
          <Alert>{notice}</Alert>
        </div>
      )}
    </>
  );
}
export default function NoteDetail({ params }: RouteProps<AnyParams>) {
  return <NoteDetailView key={params.noteId} noteId={params.noteId!} />;
}
