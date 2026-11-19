import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRoutesStub, Outlet, useActionData, useLoaderData } from "react-router";
import { describe, expect, it } from "vitest";

import { renderPage, routeArgs, SHELL } from "../../test/render.tsx";
import { formPost, pageRequest, routeContext } from "../../test/route-context.ts";
import NotePage, { action, loader, shouldRevalidate } from "./note.tsx";

const NOTE = { id: "n1", title: "Shopping list", body: "Bread", published: false };

const NOTE_LOADED = {
  loaderData: { "routes/shell": SHELL, "routes/note": { missing: false, note: NOTE } },
};

describe("note loader", () => {
  it("reads the person's note, and answers 404 with the not-found copy for one they cannot see", async () => {
    const found = routeContext(() => ({ status: 200, body: { note: NOTE } }));
    const loaded = await loader(
      routeArgs(pageRequest("/notes/n%201"), found.context, { noteId: "n 1" }),
    );
    expect(loaded.data).toEqual({ missing: false, note: NOTE });
    expect(found.calls[0]?.path).toBe("/api/notes/n%201");
    const missing = routeContext(() => ({ status: 404, body: {} }));
    const answered = await loader(
      routeArgs(pageRequest("/notes/x"), missing.context, { noteId: "x" }),
    );
    expect(answered.data).toEqual({ missing: true });
    expect(answered.init?.status).toBe(404);
  });
});

describe("note revalidation", () => {
  it("keeps the page after a refused action and reloads it after any other", () => {
    const args = (actionResult: unknown, defaultShouldRevalidate: boolean) =>
      ({ actionResult, defaultShouldRevalidate }) as Parameters<typeof shouldRevalidate>[0];
    expect(shouldRevalidate(args({ error: "x" }, true))).toBe(false);
    expect(shouldRevalidate(args({ fieldError: "x", draft: {} }, true))).toBe(false);
    expect(shouldRevalidate(args({ ok: "Changes saved." }, true))).toBe(true);
    expect(shouldRevalidate(args(null, true))).toBe(true);
    expect(shouldRevalidate(args(undefined, false))).toBe(false);
  });
});

describe("note action", () => {
  const post = (fields: Record<string, string>) => formPost("/notes/n1", fields);

  it("saves the title and body it was sent, trimming the title", async () => {
    const { context, calls } = routeContext(() => ({ status: 200, body: { note: NOTE } }));
    expect(
      await action(
        routeArgs(post({ intent: "save", title: " Groceries ", body: "Milk" }), context, {
          noteId: "n1",
        }),
      ),
    ).toEqual({ ok: "Changes saved." });
    expect(calls[0]).toMatchObject({
      method: "PATCH",
      path: "/api/notes/n1",
      body: { title: "Groceries", body: "Milk" },
    });
  });

  it("saves an omitted note body as empty text", async () => {
    const { context, calls } = routeContext(() => ({ status: 200, body: { note: NOTE } }));
    await action(routeArgs(post({ title: "Empty note" }), context, { noteId: "n1" }));
    expect(calls[0]?.body).toEqual({ title: "Empty note", body: "" });
  });

  it.each(["save", "publish", "delete"])(
    "sends an unexpected %s refusal to the route boundary",
    async (intent) => {
      const { context } = routeContext(() => ({ status: 503 }));
      await expect(
        action(routeArgs(post({ intent, title: "Draft" }), context, { noteId: "n1" })),
      ).rejects.toMatchObject({ init: { status: 503 } });
    },
  );

  it("hands a refused save its draft back, worded by why", async () => {
    const draft = { title: "Groceries", body: "Milk" };
    const empty = routeContext(() => ({ status: 200 }));
    expect(
      await action(
        routeArgs(post({ intent: "save", title: " ", body: "Milk" }), empty.context, {
          noteId: "n1",
        }),
      ),
    ).toEqual({ fieldError: "Give your note a title.", draft: { title: "", body: "Milk" } });
    expect(empty.calls).toEqual([]);
    for (const [status, result] of [
      [400, { fieldError: "Give your note a title.", draft }],
      [403, { error: "Verify your email before changing a note.", draft }],
      [404, { error: "This note no longer exists.", draft }],
    ] as const) {
      const { context } = routeContext(() => ({ status, body: {} }));
      expect(
        await action(routeArgs(post({ intent: "save", ...draft }), context, { noteId: "n1" })),
      ).toEqual(result);
    }
  });

  it("publishes, and words a refusal", async () => {
    const done = routeContext(() => ({
      status: 200,
      body: { note: { ...NOTE, published: true } },
    }));
    expect(
      await action(routeArgs(post({ intent: "publish" }), done.context, { noteId: "n1" })),
    ).toEqual({ ok: "Note published." });
    expect(done.calls[0]).toMatchObject({ method: "POST", path: "/api/notes/n1/publish" });
    for (const [status, error] of [
      [403, "You do not have permission to publish this note."],
      [404, "This note no longer exists."],
    ] as const) {
      const { context } = routeContext(() => ({ status, body: {} }));
      expect(
        await action(routeArgs(post({ intent: "publish" }), context, { noteId: "n1" })),
      ).toEqual({
        error,
      });
    }
  });

  it("deletes and goes back to the notes saying so, a note already gone included", async () => {
    for (const status of [204, 404]) {
      const { context, calls } = routeContext(() => ({ status }));
      const response = (await action(
        routeArgs(post({ intent: "delete" }), context, { noteId: "n1" }),
      )) as Response;
      expect(response.headers.get("location")).toBe("/notes?deleted=1");
      expect(calls[0]).toMatchObject({ method: "DELETE", path: "/api/notes/n1" });
    }
    const refused = routeContext(() => ({ status: 403, body: {} }));
    expect(
      await action(routeArgs(post({ intent: "delete" }), refused.context, { noteId: "n1" })),
    ).toEqual({ error: "Verify your email before deleting a note." });
  });
});

describe("Note page", () => {
  it("shows a save confirmation and confirms which note to delete", () => {
    renderPage(
      NotePage,
      { loaderData: { missing: false, note: NOTE }, actionData: { ok: "Changes saved." } },
      { path: "/notes/n1?confirm=delete" },
    );
    expect(screen.getByText("Changes saved.")).toBeVisible();
    const dialog = screen.getByRole("dialog", { name: "Delete Shopping list?" });
    const button = dialog.querySelector("button");
    expect(button).toHaveAttribute("name", "intent");
    expect(button).toHaveValue("delete");
  });

  it("shows the note to edit, offers Publish to a person who may, and Delete behind a confirmation", async () => {
    renderPage(NotePage, { loaderData: { missing: false, note: NOTE } }, { path: "/notes/n1" });
    expect(screen.getByRole("heading", { level: 1, name: "Shopping list" })).toBeInTheDocument();
    expect(screen.getByText("Draft")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("Shopping list");
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("Bread");
    expect(screen.getByRole("button", { name: "Publish note" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Delete note" })).toHaveAttribute(
      "href",
      "/notes/n1?confirm=delete",
    );
  });

  it("says publishing is not available to a person who may not, and hides it once published", async () => {
    const view = renderPage(
      NotePage,
      { loaderData: { missing: false, note: NOTE } },
      { path: "/notes/n1", shell: { ...SHELL, canPublish: false } },
    );
    expect(screen.getByText("Publishing is not available for your account.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Publish note" })).not.toBeInTheDocument();
    view.unmount();
    renderPage(
      NotePage,
      { loaderData: { missing: false, note: { ...NOTE, published: true } } },
      { path: "/notes/n1" },
    );
    expect(screen.getByText("Published")).toBeVisible();
    expect(screen.queryByRole("region", { name: "Publish note" })).not.toBeInTheDocument();
  });

  it("answers a note the person cannot see as not found, with a way back", async () => {
    renderPage(NotePage, { loaderData: { missing: true } }, { path: "/notes/x" });
    expect(screen.getByRole("heading", { name: "Note not found" })).toBeInTheDocument();
    expect(screen.getByText(/may belong to another account/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to notes" })).toHaveAttribute("href", "/notes");
  });

  it("keeps the draft and says so when the note was deleted elsewhere before a save", async () => {
    let deleted = false;
    const Stub = createRoutesStub([
      {
        id: "routes/shell",
        path: "/",
        loader: () => SHELL,
        Component: Outlet,
        HydrateFallback: () => null,
        children: [
          {
            id: "routes/note",
            path: "notes/:noteId",
            loader: () => (deleted ? { missing: true } : { missing: false, note: NOTE }),
            shouldRevalidate,
            action: () => {
              deleted = true;
              return {
                error: "This note no longer exists.",
                draft: { title: "Shopping list", body: "Bread, milk" },
              };
            },
            HydrateFallback: () => null,
            Component: () => (
              <NotePage
                {...({
                  loaderData: useLoaderData(),
                  actionData: useActionData(),
                } as unknown as Parameters<typeof NotePage>[0])}
              />
            ),
          },
        ],
      },
    ]);
    render(<Stub initialEntries={["/notes/n1"]} hydrationData={NOTE_LOADED} />);
    const user = userEvent.setup();
    const body = screen.getByRole("textbox", { name: "Note" });
    await user.clear(body);
    await user.type(body, "Bread, milk");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("This note no longer exists.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Note" })).toHaveValue("Bread, milk");
  });

  it("shows a refused draft even when the page reloads to a note that is gone", async () => {
    renderPage(
      NotePage,
      {
        loaderData: { missing: true },
        actionData: {
          error: "This note no longer exists.",
          draft: { title: "Shopping list", body: "Bread, milk" },
        },
      },
      { path: "/notes/n1" },
    );
    expect(screen.getByText("This note no longer exists.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Your unsaved note" })).toHaveValue(
      "Shopping list\n\nBread, milk",
    );
  });

  it("keeps a draft the API refused in the form, with the reason", async () => {
    let answer: unknown = {
      error: "Verify your email before changing a note.",
      draft: { title: "New title", body: "New body" },
    };
    const Stub = createRoutesStub([
      {
        id: "routes/shell",
        path: "/",
        loader: () => SHELL,
        Component: Outlet,
        HydrateFallback: () => null,
        children: [
          {
            id: "routes/note",
            path: "notes/:noteId",
            loader: () => ({ missing: false, note: NOTE }),
            action: () => answer,
            HydrateFallback: () => null,
            Component: () => (
              <NotePage
                {...({
                  loaderData: useLoaderData(),
                  actionData: useActionData(),
                } as unknown as Parameters<typeof NotePage>[0])}
              />
            ),
          },
        ],
      },
    ]);
    render(<Stub initialEntries={["/notes/n1"]} hydrationData={NOTE_LOADED} />);
    const user = userEvent.setup();
    const title = screen.getByRole("textbox", { name: "Title" });
    await user.clear(title);
    await user.type(title, "New title");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Verify your email before changing a note.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Title" })).toHaveValue("New title");
    answer = { fieldError: "Give your note a title.", draft: { title: "", body: "Bread" } };
    await user.clear(screen.getByRole("textbox", { name: "Title" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Give your note a title.")).toBeVisible();
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Title" })).toHaveFocus());
  });
});
