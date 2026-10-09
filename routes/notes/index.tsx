import { useEffect, useRef, useState } from "react";
import { Link as RouterLink, useLocation, useNavigate } from "react-router";
import { pageTitle } from "@/brand.ts";
import { useAccount } from "@/components/account-context.tsx";
import { useApiClient } from "@/components/api-context.ts";
import type { Note } from "@/components/note.ts";
import { ResourceState } from "@/components/resource-state.tsx";
import { useAfterCommit } from "@/components/use-after-commit.ts";
import { SignInLink } from "@/components/sign-in-link.tsx";
import { useResource } from "@/components/use-resource.ts";
import {
  Alert,
  Badge,
  Button,
  EmptyState,
  Field,
  Input,
  PageHeader,
  useNotice,
} from "@/components/ui.tsx";
export default function Notes() {
  const notes = useResource<{ notes: Note[] }>(
    "/api/notes",
    "Could not load your notes.",
  );
  const account = useAccount();
  const { send } = useApiClient();
  const [title, setTitle] = useState("");
  const [titleError, setTitleError] = useState<string | null>(null);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const afterCommit = useAfterCommit();
  const [notice, setNotice] = useNotice();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const outcome = useRef<HTMLDivElement>(null);
  const [deleted] = useState(() => new URLSearchParams(search).has("deleted"));
  useEffect(() => {
    if (!deleted) return;
    setNotice("Note deleted.");
    navigate(pathname, { replace: true });
    afterCommit(() => outcome.current?.focus());
  }, [deleted, setNotice, navigate, pathname, afterCommit]);
  return (
    <>
      <title>{pageTitle("Notes")}</title>
      <PageHeader
        title="Notes"
        description="Capture an idea and make it your own."
      />
      <section aria-label="New note" className="flex flex-col gap-3">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy.current) return;
            busy.current = true;
            setPending(true);
            setNotice(null);
            setTitleError(null);
            setSessionEnded(false);
            try {
              const result = await send("/api/notes", { title });
              if (result.status === 400) {
                setTitleError("Give your note a title.");
                afterCommit(() => input.current?.focus());
              } else if (result.status === 201) {
                setTitle((current) => current === title ? "" : current);
                setNotice("Note created.");
                await notes.reload();
                input.current?.focus();
              } else {
                setSessionEnded(result.status === 401);
                setNotice(
                  result.status === 403
                    ? "Verify your email before creating a note."
                    : result.status === 401
                    ? "Your session ended. Sign in to save this note."
                    : "Could not create your note. Please try again.",
                );
              }
            } catch {
              setNotice("Could not create your note. Please try again.");
            } finally {
              busy.current = false;
              setPending(false);
            }
          }}
        >
          <div className="min-w-0 flex-1">
            <Field label="Note title" error={titleError}>
              {(props) => (
                <Input
                  {...props}
                  ref={input}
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
          </div>
          <Button
            type="submit"
            pending={pending}
            disabled={account.data?.emailVerified === false}
          >
            {pending ? "Creating…" : "Create note"}
          </Button>
        </form>
        {notice && (
          <div ref={outcome} tabIndex={-1}>
            <Alert>
              <p>
                {notice}
                {sessionEnded && (
                  <>
                    {" "}
                    <SignInLink className="font-medium underline underline-offset-2" />
                  </>
                )}
              </p>
            </Alert>
          </div>
        )}
      </section>
      <ResourceState resource={notes} label="Loading notes" />
      {notes.data && (notes.data.notes.length
        ? (
          <ul
            role="list"
            className="divide-y divide-border border-y border-border"
          >
            {notes.data.notes.map((note) => (
              <li key={note.id}>
                <RouterLink
                  to={`/notes/${encodeURIComponent(note.id)}`}
                  className="flex min-h-14 items-center justify-between gap-3 rounded-sm py-4 font-medium text-ink hover:bg-border/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <span className="min-w-0 break-words">{note.title}</span>
                  <Badge variant={note.published ? "ok" : "outline"}>
                    {note.published ? "Published" : "Draft"}
                  </Badge>
                </RouterLink>
              </li>
            ))}
          </ul>
        )
        : (
          <EmptyState
            title="No notes yet"
            description="Give your first idea a title to get started."
            action={
              <Button
                variant="outline"
                type="button"
                onClick={() => input.current?.focus()}
              >
                Write your first note
              </Button>
            }
          />
        ))}
    </>
  );
}
