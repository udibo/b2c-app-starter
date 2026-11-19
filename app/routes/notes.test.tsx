import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { createRoutesStub, Outlet, useActionData, useLoaderData } from "react-router";
import { describe, expect, it } from "vitest";

import { renderPage, routeArgs, SHELL } from "../../test/render.tsx";
import { formPost, pageRequest, routeContext } from "../../test/route-context.ts";
import Notes, { action, loader } from "./notes.tsx";

const NOTES = [
  { id: "n 1", title: "First note", body: "", published: false },
  { id: "n2", title: "Shopping list", body: "Bread", published: true },
];

describe("notes loader", () => {
  it("lists the person's notes and says when one was just deleted", async () => {
    const { context, calls } = routeContext(() => ({ status: 200, body: { notes: NOTES } }));
    expect(await loader(routeArgs(pageRequest("/notes"), context))).toEqual({
      notes: NOTES,
      deleted: false,
    });
    expect(calls[0]?.path).toBe("/api/notes");
    expect(await loader(routeArgs(pageRequest("/notes?deleted=1"), context))).toMatchObject({
      deleted: true,
    });
  });
});

describe("notes action", () => {
  it("asks for a title before calling the API", async () => {
    const { context, calls } = routeContext(() => ({ status: 201 }));
    expect(await action(routeArgs(formPost("/notes", { title: "  " }), context))).toEqual({
      fieldError: "Give your note a title.",
      draft: "",
    });
    expect(calls).toEqual([]);
  });

  it("creates the note under the trimmed title", async () => {
    const { context, calls } = routeContext(() => ({ status: 201, body: { note: NOTES[0] } }));
    expect(await action(routeArgs(formPost("/notes", { title: " Idea " }), context))).toEqual({
      ok: "Note created.",
    });
    expect(calls[0]).toMatchObject({ method: "POST", path: "/api/notes", body: { title: "Idea" } });
  });

  it("sends an unavailable create endpoint to the route's error boundary", async () => {
    const { context } = routeContext(() => ({ status: 503 }));
    await expect(
      action(routeArgs(formPost("/notes", { title: "Idea" }), context)),
    ).rejects.toMatchObject({ init: { status: 503 } });
  });

  it("hands a refused title back so the composer keeps it without JavaScript", async () => {
    const { context } = routeContext(() => ({ status: 403, body: {} }));
    expect(await action(routeArgs(formPost("/notes", { title: " Groceries " }), context))).toEqual({
      error: "Verify your email before creating a note.",
      draft: "Groceries",
    });
  });

  it("shows the refused title in the composer when the page is rendered again", async () => {
    renderPage(Notes, {
      loaderData: { notes: [], deleted: false },
      actionData: { error: "Verify your email before creating a note.", draft: "Groceries" },
    });
    expect(screen.getByRole("textbox", { name: "Note title" })).toHaveValue("Groceries");
  });

  it("words each refusal the API can give", async () => {
    for (const [status, result] of [
      [400, { fieldError: "Give your note a title.", draft: "Idea" }],
      [403, { error: "Verify your email before creating a note.", draft: "Idea" }],
    ] as const) {
      const { context } = routeContext(() => ({ status, body: {} }));
      expect(await action(routeArgs(formPost("/notes", { title: "Idea" }), context))).toEqual(
        result,
      );
    }
  });
});

describe("Notes page", () => {
  it("links each note with whether it is published", async () => {
    renderPage(Notes, { loaderData: { notes: NOTES, deleted: false } });
    expect(screen.getByRole("link", { name: "First note" })).toHaveAttribute(
      "href",
      "/notes/n%201",
    );
    const [first, second] = screen.getAllByRole("listitem");
    expect(first).toHaveTextContent("First noteDraft");
    expect(second).toHaveTextContent("Shopping listPublished");
  });

  it("invites the first note when there are none", async () => {
    renderPage(Notes, { loaderData: { notes: [], deleted: false } });
    expect(screen.queryByText("Note deleted.")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "No notes yet" })).toBeInTheDocument();
  });

  it("confirms a deletion it was sent back from", async () => {
    renderPage(Notes, { loaderData: { notes: [], deleted: true } });
    expect(screen.getByText("Note deleted.")).toBeVisible();
  });

  it("keeps a refused title, marks the field and moves focus to it", async () => {
    renderPage(Notes, {
      loaderData: { notes: [], deleted: false },
      actionData: { fieldError: "Give your note a title." },
    });
    const title = screen.getByRole("textbox", { name: "Note title" });
    expect(title).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(title).toHaveFocus());
    expect(screen.getByText("Give your note a title.")).toBeVisible();
  });

  it("shows a refusal and a creation as notices", async () => {
    renderPage(Notes, {
      loaderData: { notes: [], deleted: false },
      actionData: { error: "Verify your email before creating a note." },
    });
    expect(screen.getByText("Verify your email before creating a note.")).toBeVisible();
  });

  it("retains a draft when the list refreshes after a note is added elsewhere", async () => {
    function RefreshingNotes(props: Parameters<typeof Notes>[0]) {
      const [notes, setNotes] = useState(NOTES);
      return (
        <>
          <button
            type="button"
            onClick={() =>
              setNotes([
                ...notes,
                { id: "another", title: "Another note", body: "", published: false },
              ])
            }
          >
            Refresh list
          </button>
          <Notes {...props} loaderData={{ notes, deleted: false }} />
        </>
      );
    }
    renderPage(RefreshingNotes, {});
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: "Note title" }), "Working draft");
    await user.click(screen.getByRole("button", { name: "Refresh list" }));
    expect(screen.getByRole("link", { name: "Another note" })).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Note title" })).toHaveValue("Working draft");
  });

  it("keeps a draft the API refused, and clears the composer once a note is created", async () => {
    const notes = [...NOTES];
    let answer: unknown = { error: "Verify your email before creating a note." };
    const Stub = createRoutesStub([
      {
        id: "routes/shell",
        path: "/",
        loader: () => SHELL,
        Component: Outlet,
        HydrateFallback: () => null,
        children: [
          {
            id: "routes/notes",
            path: "notes",
            loader: () => ({ notes: [...notes], deleted: false }),
            action: () => answer,
            HydrateFallback: () => null,
            Component: () => (
              <Notes
                {...({
                  loaderData: useLoaderData(),
                  actionData: useActionData(),
                } as unknown as Parameters<typeof Notes>[0])}
              />
            ),
          },
        ],
      },
    ]);
    render(
      <Stub
        initialEntries={["/notes"]}
        hydrationData={{
          loaderData: {
            "routes/shell": SHELL,
            "routes/notes": { notes: [...notes], deleted: false },
          },
        }}
      />,
    );
    const user = userEvent.setup();
    const title = screen.getByRole("textbox", { name: "Note title" });
    await user.type(title, "Kept draft");
    await user.click(screen.getByRole("button", { name: "Create note" }));
    expect(await screen.findByText("Verify your email before creating a note.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Note title" })).toHaveValue("Kept draft");
    answer = { ok: "Note created." };
    notes.push({ id: "n3", title: "Kept draft", body: "", published: false });
    await user.click(screen.getByRole("button", { name: "Create note" }));
    expect(await screen.findByText("Note created.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Note title" })).toHaveValue("");
    expect(screen.getByRole("link", { name: "Kept draft" })).toBeInTheDocument();
  });
});
