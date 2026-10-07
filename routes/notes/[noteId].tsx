import { useEffect, useRef, useState } from "react";
import type { AnyParams, RouteProps } from "@udibo/juniper";
import { pageTitle } from "@/brand.ts";
import { useAccount } from "@/components/account-context.tsx";
import { useApiClient } from "@/components/api-context.ts";
import type { Note } from "@/components/note.ts";
import { ResourceState } from "@/components/resource-state.tsx";
import { useAfterCommit } from "@/components/use-after-commit.ts";
import { useResource } from "@/components/use-resource.ts";
import {
  Alert,
  Badge,
  Breadcrumb,
  Button,
  Link,
  PageHeader,
  useNotice,
} from "@/components/ui.tsx";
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
  const missing = note.status === 404;
  const title = note.data?.note.title ?? (missing ? "Note not found" : "Note");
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
          actions={note.data && (
            <Badge variant={note.data.note.published ? "ok" : "outline"}>
              {note.data.note.published ? "Published" : "Draft"}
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
      {note.data && (
        <>
          {!note.data.note.published && (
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
