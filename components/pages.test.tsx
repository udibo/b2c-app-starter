import "@udibo/juniper/utils/global-jsdom";
import {
  assert,
  assertEquals,
  assertFalse,
  assertStringIncludes,
} from "@std/assert";
import { afterEach, describe, it } from "@std/testing/bdd";
import {
  act,
  configure,
  fireEvent,
  render,
  type RenderResult,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { SIGNED_OUT } from "@udibo/oauth2/client";
import { OAuth2Provider } from "@udibo/oauth2/react";
import { browserClient } from "@/oauth2/browser-client.ts";
import { AppShell } from "./app-shell.tsx";
import type { ApiAnswer } from "@/api-client.ts";
import { AccountContext, type Profile } from "./account-context.tsx";
import { type ApiClient, ApiContext } from "./api-context.ts";
import { LiveRegion } from "./ui.tsx";
import Notes from "@/routes/notes/index.tsx";
import { NoteDetailView } from "@/routes/notes/[noteId].tsx";
import { Preferences } from "@/routes/settings/index.tsx";
import Notifications, {
  NotificationForm,
} from "@/routes/settings/notifications.tsx";
import { Devices, SignInMethods } from "@/routes/settings/security.tsx";
import { ErrorBoundary as RootErrorBoundary } from "@/routes/main.tsx";
import { deviceLabel, lastActive } from "./device-label.ts";
configure({ asyncUtilTimeout: 10_000 });
const mounted: RenderResult[] = [];
afterEach(() => {
  for (const result of mounted.splice(0)) {
    result.unmount();
    result.container.remove();
  }
});
const profile: Profile = {
  subject: "ada",
  username: "ada",
  name: "Ada Lovelace",
  email: "ada@example.com",
  emailVerified: true,
  permissions: ["notes:publish"],
};
function mount(
  page: ReactElement,
  callApi: ApiClient["callApi"],
  person = profile,
  path = "/notes",
): RenderResult {
  const client: ApiClient = {
    callApi,
    send: (url, body) =>
      callApi(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
  };
  const result = render(
    <MemoryRouter initialEntries={[path]}>
      <ApiContext.Provider value={client}>
        <AccountContext.Provider
          value={{
            data: person,
            loading: false,
            error: null,
            status: 200,
            reload: () => Promise.resolve(),
          }}
        >
          <LiveRegion>{page}</LiveRegion>
        </AccountContext.Provider>
      </ApiContext.Provider>
    </MemoryRouter>,
  );
  for (const dialog of result.container.querySelectorAll("dialog")) {
    dialog.showModal = () => dialog.setAttribute("open", "");
    dialog.close = () => dialog.removeAttribute("open");
  }
  mounted.push(result);
  return result;
}
function announced(): string | undefined {
  return document.querySelector('[role="status"][aria-live="polite"]')
    ?.textContent?.trim();
}
const emptyCases = [
  {
    name: "Notes",
    page: <Notes />,
    body: { notes: [] },
    empty: "No notes yet",
  },
  {
    name: "Devices",
    page: <Devices />,
    body: { sessions: [] },
    empty: "No active devices",
  },
  {
    name: "Sign-in methods",
    page: <SignInMethods security="https://identity.example/security" />,
    body: { identities: [], hasPassword: false },
    empty: "No connected sign-in accounts.",
  },
];
describe("consumer page states", () => {
  it("recovers a failed account load on a note page without claiming permission is denied", async () => {
    let profileCalls = 0;
    mount(
      <OAuth2Provider
        client={browserClient}
        initialState={{ isAuthenticated: true, user: { sub: "ada" } }}
      >
        <Routes>
          <Route element={<AppShell />}>
            <Route
              path="/notes/one"
              element={<NoteDetailView noteId="one" />}
            />
          </Route>
        </Routes>
      </OAuth2Provider>,
      (path) =>
        Promise.resolve(
          path === "/api/me"
            ? (++profileCalls === 1
              ? { status: 502, body: {} }
              : { status: 200, body: profile })
            : {
              status: 200,
              body: {
                note: { id: "one", title: "One idea", published: false },
              },
            },
        ),
      profile,
      "/notes/one",
    );
    await screen.findByRole("heading", { name: "One idea" });
    assertFalse(
      screen.queryByText("Publishing is not available for your account."),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    await waitFor(() =>
      assertFalse(
        (screen.getByRole("button", {
          name: "Publish note",
        }) as HTMLButtonElement).disabled,
      )
    );
    assertEquals(profileCalls, 2);
  });
  it("retries a notification load failure and restores the saved address", async () => {
    let calls = 0;
    mount(
      <Notifications />,
      () =>
        Promise.resolve(
          ++calls === 1
            ? { status: 502, body: {} }
            : { status: 200, body: { email: "updates@example.com" } },
        ),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    const input = await screen.findByRole("textbox", {
      name: "Notification email",
    }) as HTMLInputElement;
    assertEquals(input.value, "updates@example.com");
    assertEquals(calls, 2);
  });
  for (const item of emptyCases) {
    it(`${item.name} loads, retries a failure, and shows its empty state`, async () => {
      const first = Promise.withResolvers<ApiAnswer>();
      let calls = 0;
      const result = mount(
        item.page,
        () =>
          ++calls === 1
            ? first.promise
            : Promise.resolve({ status: 200, body: item.body }),
      );
      assert(result.container.querySelector('[aria-busy="true"]'));
      await act(() =>
        first.resolve({
          status: 502,
          body: { detail: "private database connection" },
        })
      );
      assertFalse(result.container.textContent?.includes("private database"));
      fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
      await screen.findAllByText(item.empty);
      assertEquals(calls, 2);
    });
  }
  it("keeps the current page and query when a request reports an expired session", async () => {
    mount(
      <Notes />,
      () => Promise.resolve({ status: 401, body: {} }),
      profile,
      "/notes?view=drafts#latest",
    );
    const signIn = await screen.findByRole("link", { name: "Sign in" });
    assertEquals(
      signIn.getAttribute("href"),
      "/auth/login?return_to=%2Fnotes%3Fview%3Ddrafts%23latest",
    );
  });
  it("explains missing notes without treating them as retryable server errors", async () => {
    mount(
      <NoteDetailView noteId="missing" />,
      () => Promise.resolve({ status: 404, body: {} }),
    );
    await screen.findAllByText("Note not found");
    assertFalse(screen.queryByRole("button", { name: "Retry" }));
    assertEquals(
      screen.getByRole("link", { name: "Back to notes" }).getAttribute("href"),
      "/notes",
    );
  });
  it("moves focus to a note's title when it opens", async () => {
    mount(
      <NoteDetailView noteId="one" />,
      () =>
        Promise.resolve({
          status: 200,
          body: { note: { id: "one", title: "First idea", published: false } },
        }),
    );
    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "First idea",
    });
    await waitFor(() =>
      assert(document.activeElement === heading, "focus is on the note title")
    );
  });
  it("gives a note page exactly one h1 while loading, missing and failed", async () => {
    const loading = Promise.withResolvers<ApiAnswer>();
    const first = mount(
      <NoteDetailView noteId="slow" />,
      () => loading.promise,
    );
    assertEquals(first.container.querySelectorAll("h1").length, 1);
    await act(() => loading.resolve({ status: 404, body: {} }));
    await screen.findAllByText("Note not found");
    assertEquals(first.container.querySelectorAll("h1").length, 1);
    assertEquals(
      first.container.querySelector("h1")?.textContent,
      "Note not found",
    );
    const failed = mount(
      <NoteDetailView noteId="broken" />,
      () => Promise.resolve({ status: 502, body: {} }),
    );
    await within(failed.container).findByRole("button", { name: "Retry" });
    assertEquals(failed.container.querySelectorAll("h1").length, 1);
  });
  it("tells a person whose cookie outlived their session to sign in again", () => {
    mount(
      <OAuth2Provider
        client={browserClient}
        initialState={{ isAuthenticated: false, isLoading: false, user: null }}
      >
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/notes" element={<Notes />} />
          </Route>
        </Routes>
      </OAuth2Provider>,
      () => Promise.resolve({ status: 401, body: {} }),
    );
    screen.getByRole("heading", { level: 1, name: "Your session ended" });
    assertEquals(
      screen.getByRole("link", { name: "Sign in" }).getAttribute("href"),
      "/auth/login?return_to=%2Fnotes",
    );
  });
  it("names the account menu with the person's visible name", async () => {
    mount(
      <OAuth2Provider
        client={browserClient}
        initialState={{ isAuthenticated: true, user: { sub: "ada" } }}
      >
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/notes" element={<p>Notes</p>} />
          </Route>
        </Routes>
      </OAuth2Provider>,
      () => Promise.resolve({ status: 200, body: profile }),
    );
    const menu = await screen.findByRole("button", { name: /Ada Lovelace/ });
    assertEquals(menu.getAttribute("aria-expanded"), "false");
  });
  it("locks notification settings behind confirmation", async () => {
    mount(
      <Notifications />,
      () =>
        Promise.resolve({
          status: 403,
          body: { error: "reauthentication_required" },
        }),
    );
    const link = await screen.findByRole("link", {
      name: "Confirm your identity",
    });
    assertStringIncludes(link.getAttribute("href")!, "/auth/reauthenticate");
    assertFalse(screen.queryByRole("textbox"));
    assertEquals(
      link.parentElement!.textContent!.trim(),
      "Confirm your identity",
      "the action link stands outside the tinted notice, where its accent colour keeps 4.5:1",
    );
  });
  it("keeps the unverified-email action link outside the tinted notice", async () => {
    mount(
      <OAuth2Provider
        client={browserClient}
        initialState={{ isAuthenticated: true, user: { sub: "ben" } }}
      >
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/notes" element={<p>Notes</p>} />
          </Route>
        </Routes>
      </OAuth2Provider>,
      () =>
        Promise.resolve({
          status: 200,
          body: { ...profile, emailVerified: false },
        }),
    );
    const link = await screen.findByRole("link", { name: "Review your email" });
    assertEquals(link.getAttribute("href"), "/settings");
    screen.getByText("Verify your email before creating a note.");
    assertEquals(
      link.parentElement!.textContent!.trim(),
      "Review your email",
      "the action link stands outside the tinted notice, where its accent colour keeps 4.5:1",
    );
  });
});
describe("consumer writes", () => {
  it("preserves a newer draft typed while an earlier note is being created", async () => {
    const creation = Promise.withResolvers<ApiAnswer>();
    mount(
      <Notes />,
      (_path, init) =>
        init?.method === "POST"
          ? creation.promise
          : Promise.resolve({ status: 200, body: { notes: [] } }),
    );
    const input = screen.getByRole("textbox", {
      name: "Note title",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "First idea" } });
    fireEvent.submit(input.closest("form")!);
    fireEvent.change(input, { target: { value: "Next idea" } });
    await act(() => creation.resolve({ status: 201, body: {} }));
    assertEquals(input.value, "Next idea");
  });
  it("retains a refused note title, blocks duplicate submissions, and clears only after creation", async () => {
    const result = Promise.withResolvers<ApiAnswer>();
    let writes = 0;
    let succeed = false;
    mount(<Notes />, (path, init) => {
      if (path === "/api/notes" && init?.method === "POST") {
        writes++;
        return succeed
          ? Promise.resolve({
            status: 201,
            body: { note: { id: "one", title: "Keep this", published: false } },
          })
          : result.promise;
      }
      return Promise.resolve({ status: 200, body: { notes: [] } });
    });
    const input = screen.getByRole("textbox", {
      name: "Note title",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Keep this" } });
    const form = input.closest("form")!;
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    assertEquals(writes, 1);
    await act(() =>
      result.resolve({ status: 502, body: { detail: "secret" } })
    );
    await screen.findAllByText("Could not create your note. Please try again.");
    assertEquals(input.value, "Keep this");
    succeed = true;
    fireEvent.submit(form);
    await screen.findAllByText("Note created.");
    await waitFor(() => assertEquals(input.value, ""));
    assertEquals(writes, 2);
    await waitFor(() => assert(document.activeElement === input));
  });
  it("shows a refused note title in its field and moves focus there", async () => {
    mount(<Notes />, (_path, init) =>
      Promise.resolve(
        init?.method === "POST"
          ? {
            status: 400,
            body: { error: "invalid_request", detail: "private detail" },
          }
          : { status: 200, body: { notes: [] } },
      ));
    const input = screen.getByRole("textbox", {
      name: "Note title",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.submit(input.closest("form")!);
    await screen.findAllByText("Give your note a title.");
    assertEquals(input.getAttribute("aria-invalid"), "true");
    assertStringIncludes(
      document.getElementById(input.getAttribute("aria-describedby")!)
        ?.textContent ?? "",
      "Give your note a title.",
    );
    await waitFor(() =>
      assert(document.activeElement === input, "focus is on the title field")
    );
    fireEvent.change(input, { target: { value: "A real idea" } });
    assertFalse(input.getAttribute("aria-invalid"));
  });
  it("shows a refused notification address in its field and moves focus there", async () => {
    mount(
      <NotificationForm initialEmail="old@example.com" />,
      () =>
        Promise.resolve({
          status: 400,
          body: { error: "invalid_request", detail: "private detail" },
        }),
    );
    const input = screen.getByRole("textbox", {
      name: "Notification email",
    }) as HTMLInputElement;
    input.focus();
    fireEvent.change(input, { target: { value: "not-an-address@x" } });
    fireEvent.submit(input.closest("form")!);
    await screen.findAllByText("Enter a valid email address.");
    assertEquals(input.getAttribute("aria-invalid"), "true");
    assertEquals(input.value, "not-an-address@x");
    assertFalse(document.body.textContent?.includes("private detail"));
    await waitFor(() =>
      assert(document.activeElement === input, "focus is on the email field")
    );
  });
  it("keeps unverified creation unavailable", () => {
    mount(
      <Notes />,
      () => Promise.resolve({ status: 200, body: { notes: [] } }),
      { ...profile, emailVerified: false },
    );
    assertEquals(
      (screen.getByRole("button", { name: "Create note" }) as HTMLButtonElement)
        .disabled,
      true,
    );
  });
  it("saves a note's title and body, keeping the draft through a refused save", async () => {
    const saves: unknown[] = [];
    let stored = { id: "one", title: "First idea", body: "", published: false };
    let refuse = true;
    mount(<NoteDetailView noteId="one" />, (_path, init) => {
      if (init?.method === "PATCH") {
        saves.push(JSON.parse(String(init.body)));
        if (refuse) {
          return Promise.resolve({ status: 502, body: { detail: "secret" } });
        }
        stored = { ...stored, ...saves.at(-1) as object };
        return Promise.resolve({ status: 200, body: { note: stored } });
      }
      return Promise.resolve({ status: 200, body: { note: stored } });
    });
    const title = await screen.findByRole("textbox", {
      name: "Title",
    }) as HTMLInputElement;
    const body = screen.getByRole("textbox", {
      name: "Note",
    }) as HTMLTextAreaElement;
    fireEvent.change(title, { target: { value: "Better idea" } });
    fireEvent.change(body, { target: { value: "All of it, written down." } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findAllByText(
      "Could not save your changes. Please try again.",
    );
    assertEquals(
      announced(),
      "Could not save your changes. Please try again.",
    );
    assertFalse(document.body.textContent?.includes("secret"));
    assertEquals([title.value, body.value], [
      "Better idea",
      "All of it, written down.",
    ]);
    refuse = false;
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findAllByText("Changes saved.");
    await screen.findByRole("heading", { level: 1, name: "Better idea" });
    assertEquals(saves, [
      { title: "Better idea", body: "All of it, written down." },
      { title: "Better idea", body: "All of it, written down." },
    ]);
    await waitFor(() =>
      assertEquals(document.activeElement?.textContent, "Changes saved.")
    );
    refuse = true;
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      assertEquals(
        announced(),
        "Could not save your changes. Please try again.",
        "a failed save is read out, like every other outcome",
      )
    );
    assertFalse(
      document.body.textContent?.includes("Changes saved."),
      "an earlier save's success does not stand beside a later failure",
    );
  });
  it("shows a refused edit title in its field and moves focus there", async () => {
    mount(<NoteDetailView noteId="one" />, (_path, init) =>
      Promise.resolve(
        init?.method === "PATCH"
          ? { status: 400, body: { error: "invalid_request" } }
          : {
            status: 200,
            body: {
              note: { id: "one", title: "First", body: "", published: false },
            },
          },
      ));
    const title = await screen.findByRole("textbox", {
      name: "Title",
    }) as HTMLInputElement;
    fireEvent.change(title, { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findAllByText("Give your note a title.");
    assertEquals(title.getAttribute("aria-invalid"), "true");
    await waitFor(() =>
      assert(document.activeElement === title, "focus is on the title field")
    );
  });
  it("keeps an unsaved edit when the note is published", async () => {
    const reloaded = Promise.withResolvers<ApiAnswer>();
    let published = false;
    mount(<NoteDetailView noteId="one" />, (_path, init) => {
      if (init?.method === "POST") {
        published = true;
        return Promise.resolve({ status: 200, body: {} });
      }
      const answer = {
        status: 200,
        body: {
          note: { id: "one", title: "First", body: "Saved", published },
        },
      };
      return published ? reloaded.promise : Promise.resolve(answer);
    });
    const body = await screen.findByRole("textbox", {
      name: "Note",
    }) as HTMLTextAreaElement;
    fireEvent.change(body, { target: { value: "Not saved yet" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish note" }));
    await screen.findByLabelText("Loading note");
    await act(() =>
      reloaded.resolve({
        status: 200,
        body: {
          note: { id: "one", title: "First", body: "Saved", published: true },
        },
      })
    );
    await screen.findAllByText("Note published.");
    assertFalse(screen.queryByRole("button", { name: "Publish note" }));
    assertEquals(
      (screen.getByRole("textbox", { name: "Note" }) as HTMLTextAreaElement)
        .value,
      "Not saved yet",
    );
  });
  it("confirms before deleting a note, then shows the list with the outcome", async () => {
    const deletes: string[] = [];
    const result = mount(
      <Routes>
        <Route path="/notes" element={<Notes />} />
        <Route
          path="/notes/:noteId"
          element={<NoteDetailView noteId="one" />}
        />
      </Routes>,
      (path, init) => {
        if (init?.method === "DELETE") {
          deletes.push(path);
          return Promise.resolve({ status: 204, body: null });
        }
        return Promise.resolve(
          path === "/api/notes" ? { status: 200, body: { notes: [] } } : {
            status: 200,
            body: {
              note: {
                id: "one",
                title: "First idea",
                body: "",
                published: false,
              },
            },
          },
        );
      },
      profile,
      "/notes/one",
    );
    const trigger = await screen.findByRole("button", { name: "Delete note" });
    for (const dialog of result.container.querySelectorAll("dialog")) {
      dialog.showModal = () => dialog.setAttribute("open", "");
      dialog.close = () => dialog.removeAttribute("open");
    }
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", {
      name: "Delete First idea?",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    assertEquals(deletes, []);
    fireEvent.click(trigger);
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Delete note",
      }),
    );
    await screen.findByRole("heading", { level: 1, name: "Notes" });
    await screen.findAllByText("Note deleted.");
    assertEquals(deletes, ["/api/notes/one"]);
    await waitFor(() =>
      assertEquals(document.activeElement?.textContent, "Note deleted.")
    );
  });
  it("keeps editing and deleting unavailable until the email is verified", async () => {
    mount(
      <NoteDetailView noteId="one" />,
      () =>
        Promise.resolve({
          status: 200,
          body: {
            note: { id: "one", title: "First", body: "", published: false },
          },
        }),
      { ...profile, emailVerified: false },
    );
    for (const name of ["Save changes", "Delete note"]) {
      assertEquals(
        (await screen.findByRole("button", { name }) as HTMLButtonElement)
          .disabled,
        true,
        name,
      );
    }
  });
  it("publishes once, removes the action, and moves focus to its result", async () => {
    const pending = Promise.withResolvers<ApiAnswer>();
    let published = false;
    let writes = 0;
    const result = mount(<NoteDetailView noteId="one" />, (_path, init) => {
      if (init?.method === "POST") {
        writes++;
        return pending.promise;
      }
      return Promise.resolve({
        status: 200,
        body: { note: { id: "one", title: "First idea", published } },
      });
    });
    const button = await screen.findByRole("button", { name: "Publish note" });
    act(() => {
      fireEvent.click(button);
      fireEvent.click(button);
    });
    assertEquals(writes, 1);
    published = true;
    await act(() => pending.resolve({ status: 200, body: {} }));
    await screen.findAllByText("Published");
    assertFalse(screen.queryByRole("button", { name: "Publish note" }));
    await waitFor(() =>
      assertEquals(document.activeElement?.textContent, "Note published.")
    );
    assertFalse(result.container.textContent?.includes("permissions claim"));
  });
  it("keeps publishing unavailable when the account lacks permission", async () => {
    mount(
      <NoteDetailView noteId="one" />,
      () =>
        Promise.resolve({
          status: 200,
          body: { note: { id: "one", title: "First idea", published: false } },
        }),
      { ...profile, permissions: [] },
    );
    const button = await screen.findByRole("button", {
      name: "Publish note",
    }) as HTMLButtonElement;
    assertEquals(button.disabled, true);
    await screen.findByText("Publishing is not available for your account.");
  });

  it("keeps a refused publish draft and explains the live permission refusal", async () => {
    mount(
      <NoteDetailView noteId="one" />,
      (_path, init) =>
        Promise.resolve(
          init?.method === "POST"
            ? { status: 403, body: { decidedBy: "permissions claim" } }
            : {
              status: 200,
              body: {
                note: { id: "one", title: "First idea", published: false },
              },
            },
        ),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Publish note" }),
    );
    await screen.findAllByText(
      "You do not have permission to publish this note.",
    );
    await screen.findAllByText("Draft");
  });
  it("saves only the display-name preference and keeps the draft after a failed save", async () => {
    const pending = Promise.withResolvers<ApiAnswer>();
    const calls: RequestInit[] = [];
    mount(<Preferences initialName="Ada" />, (_path, init) => {
      calls.push(init!);
      return pending.promise;
    });
    const input = screen.getByRole("textbox", {
      name: "Display name",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Ada L" } });
    act(() => {
      fireEvent.submit(input.closest("form")!);
      fireEvent.submit(input.closest("form")!);
    });
    assertEquals(calls.length, 1);
    assertEquals(calls[0].method, "PATCH");
    assertEquals(JSON.parse(String(calls[0].body)), {
      userMetadata: { displayName: "Ada L" },
    });
    await act(() => pending.resolve({ status: 502, body: {} }));
    await screen.findAllByText(
      "Could not save your preferences. Please try again.",
    );
    assertEquals(input.value, "Ada L");
  });
  it("retains a notification-email draft when fresh confirmation expires", async () => {
    const pending = Promise.withResolvers<ApiAnswer>();
    let calls = 0;
    mount(<NotificationForm initialEmail="old@example.com" />, () => {
      calls++;
      return pending.promise;
    });
    const input = screen.getByRole("textbox", {
      name: "Notification email",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "new@example.com" } });
    act(() => {
      fireEvent.submit(input.closest("form")!);
      fireEvent.submit(input.closest("form")!);
    });
    assertEquals(calls, 1);
    await act(() =>
      pending.resolve({
        status: 403,
        body: { error: "reauthentication_required" },
      })
    );
    await screen.findByRole("link", { name: "Confirm your identity" });
    assertEquals(input.value, "new@example.com");
  });
  it("confirms device revocation, blocks duplicate writes, and restores meaningful focus", async () => {
    const pending = Promise.withResolvers<ApiAnswer>();
    let writes = 0;
    let removed = false;
    const session = {
      id: "other",
      current: false,
      createdAt: "2026-09-27T00:00:00Z",
      lastActiveAt: "2026-09-27T00:00:00Z",
      ipAddress: null,
      userAgent: "Mozilla/5.0 Windows Chrome/130.0",
    };
    mount(<Devices />, (_path, init) => {
      if (init?.method === "POST") {
        writes++;
        return pending.promise;
      }
      return Promise.resolve({
        status: 200,
        body: { sessions: removed ? [] : [session] },
      });
    });
    const trigger = await screen.findByRole("button", {
      name: "Sign out of all other devices",
    });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog");
    assertEquals(writes, 0);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    assertEquals(writes, 0);
    fireEvent.click(trigger);
    const confirm = within(await screen.findByRole("dialog")).getByRole(
      "button",
      { name: "Sign out" },
    );
    act(() => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });
    assertEquals(writes, 1);
    removed = true;
    await act(() => pending.resolve({ status: 200, body: { revoked: 1 } }));
    await screen.findAllByText("No active devices");
    await screen.findAllByText("Signed out of all other devices.");
    await waitFor(() =>
      assert(
        document.activeElement ===
          screen.getByRole("heading", { name: "Devices" }),
        "focus returns to the device list heading",
      )
    );
  });
  it("names the device a confirmation will sign out", async () => {
    const sessions = [
      {
        id: "current",
        current: true,
        createdAt: "2026-09-27T00:00:00Z",
        lastActiveAt: "2026-09-27T00:00:00Z",
        ipAddress: null,
        userAgent: "Mozilla/5.0 Macintosh Safari/604",
      },
      {
        id: "phone",
        current: false,
        createdAt: "2026-09-27T00:00:00Z",
        lastActiveAt: "2026-09-27T00:00:00Z",
        ipAddress: null,
        userAgent: "Mozilla/5.0 Android Chrome/130.0",
      },
    ];
    mount(
      <Devices />,
      () => Promise.resolve({ status: 200, body: { sessions } }),
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Sign out Chrome on Android" }),
    );
    const one = await screen.findByRole("dialog");
    within(one).getByRole("heading", {
      name: "Sign out Chrome on Android?",
    });
    assertStringIncludes(
      one.textContent ?? "",
      "You will stay signed in on this device. Chrome on Android will need to sign in again.",
    );
    fireEvent.click(within(one).getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Sign out of all other devices" }),
    );
    const others = await screen.findByRole("dialog");
    within(others).getByRole("heading", {
      name: "Sign out of all other devices?",
    });
    assertStringIncludes(
      others.textContent ?? "",
      "You will stay signed in on this device. Your other devices will need to sign in again.",
    );
  });
  it("offers sign-in when a note cannot be saved because the session ended", async () => {
    mount(
      <Notes />,
      (_path, init) =>
        Promise.resolve(
          init?.method === "POST"
            ? { status: 401, body: {} }
            : { status: 200, body: { notes: [] } },
        ),
      profile,
      "/notes",
    );
    const input = screen.getByRole("textbox", {
      name: "Note title",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Keep this" } });
    fireEvent.submit(input.closest("form")!);
    await screen.findAllByText(
      "Your session ended. Sign in to save this note.",
    );
    const section = screen.getByRole("region", { name: "New note" });
    assertEquals(
      within(section).getByRole("link", { name: "Sign in" }).getAttribute(
        "href",
      ),
      "/auth/login?return_to=%2Fnotes",
    );
    assertEquals(input.value, "Keep this");
  });
  it("moves focus to the next device after one is signed out", async () => {
    const devices = [
      {
        id: "current",
        current: true,
        createdAt: "2026-09-27T00:00:00Z",
        lastActiveAt: "2026-09-27T00:00:00Z",
        ipAddress: null,
        userAgent: "Mozilla/5.0 Macintosh Safari/604",
      },
      {
        id: "phone",
        current: false,
        createdAt: "2026-09-27T00:00:00Z",
        lastActiveAt: "2026-09-27T00:00:00Z",
        ipAddress: null,
        userAgent: "Mozilla/5.0 Android Chrome/130.0",
      },
      {
        id: "laptop",
        current: false,
        createdAt: "2026-09-27T00:00:00Z",
        lastActiveAt: "2026-09-27T00:00:00Z",
        ipAddress: null,
        userAgent: "Mozilla/5.0 Windows Firefox/130.0",
      },
    ];
    let remaining = devices;
    mount(<Devices />, (path, init) => {
      if (init?.method === "DELETE") {
        remaining = remaining.filter((device) => !path.endsWith(device.id));
        return Promise.resolve({ status: 204, body: null });
      }
      return Promise.resolve({ status: 200, body: { sessions: remaining } });
    });
    fireEvent.click(
      await screen.findByRole("button", { name: "Sign out Chrome on Android" }),
    );
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Sign out",
      }),
    );
    await screen.findAllByText("Device signed out.");
    await waitFor(() =>
      assert(
        document.activeElement ===
          screen.getByRole("button", { name: "Sign out Firefox on Windows" }),
        "focus moves to the device that took the removed one's place",
      )
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Sign out Firefox on Windows" }),
    );
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Sign out",
      }),
    );
    await waitFor(() =>
      assertFalse(
        screen.queryByRole("button", { name: "Sign out Firefox on Windows" }),
      )
    );
    await waitFor(() =>
      assert(
        document.activeElement ===
          screen.getByRole("heading", { name: "Devices" }),
        "with no device after it, focus moves to the list heading",
      )
    );
  });
  it("moves focus to the next sign-in method after one is disconnected", async () => {
    let identities = [
      {
        id: "github",
        provider: "github",
        displayName: "GitHub",
        email: null,
        createdAt: "2026-09-27T00:00:00Z",
      },
      {
        id: "google",
        provider: "google",
        displayName: "Google",
        email: null,
        createdAt: "2026-09-27T00:00:00Z",
      },
    ];
    mount(
      <SignInMethods security="https://identity.example/security" />,
      (path, init) => {
        if (init?.method === "DELETE") {
          identities = identities.filter((item) => !path.endsWith(item.id));
          return Promise.resolve({ status: 204, body: null });
        }
        return Promise.resolve({
          status: 200,
          body: { identities, hasPassword: true },
        });
      },
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Disconnect GitHub" }),
    );
    fireEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", {
        name: "Disconnect",
      }),
    );
    await screen.findAllByText("Sign-in method disconnected.");
    await waitFor(() =>
      assert(
        document.activeElement ===
          screen.getByRole("button", { name: "Disconnect Google" }),
        "focus moves to the method that took the removed one's place",
      )
    );
  });
  it("withholds disconnect when only one sign-in method remains", async () => {
    mount(
      <SignInMethods security="https://identity.example/security" />,
      () =>
        Promise.resolve({
          status: 200,
          body: {
            identities: [{
              id: "github",
              provider: "github",
              displayName: "GitHub",
              email: null,
              createdAt: "2026-09-27T00:00:00Z",
            }],
            hasPassword: false,
          },
        }),
    );
    const button = await screen.findByRole("button", {
      name: "Disconnect GitHub",
    }) as HTMLButtonElement;
    assertEquals(button.disabled, true);
    await screen.findByText(
      "Add another sign-in method before disconnecting your last one.",
    );
  });

  it("keeps the last sign-in method and explains a server refusal inside the confirmation", async () => {
    let writes = 0;
    const identity = {
      id: "github",
      provider: "github",
      displayName: "GitHub",
      email: "ada@example.com",
      createdAt: "2026-09-27T00:00:00Z",
    };
    mount(
      <SignInMethods security="https://identity.example/security" />,
      (_path, init) => {
        if (init?.method === "DELETE") {
          writes++;
          return Promise.resolve({
            status: 409,
            body: { reason: "last_method", detail: "private" },
          });
        }
        return Promise.resolve({
          status: 200,
          body: { identities: [identity], hasPassword: true },
        });
      },
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Disconnect GitHub" }),
    );
    assertEquals(writes, 0);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Disconnect" }),
    );
    await within(dialog).findByText(
      "Add another sign-in method before disconnecting this one.",
    );
    assertEquals(writes, 1);
    assertFalse(dialog.textContent?.includes("private"));
  });
});
describe("the error page", () => {
  for (const isDevelopment of [false, true]) {
    it(
      `shows raw error text only in development (${
        isDevelopment ? "development" : "production"
      })`,
      () => {
        const props = {
          error: new Error("upstream detail"),
          loaderData: { session: SIGNED_OUT, isDevelopment },
          actionData: undefined,
          params: {},
          resetErrorBoundary: () => {},
        } as unknown as Parameters<typeof RootErrorBoundary>[0];
        const result = render(<RootErrorBoundary {...props} />);
        mounted.push(result);
        screen.getByRole("heading", { level: 1, name: "Something went wrong" });
        assertEquals(
          result.container.textContent?.includes("upstream detail"),
          isDevelopment,
        );
      },
    );
  }
});
describe("device descriptions", () => {
  it("names common browsers and platforms without exposing a raw user agent", () => {
    assertEquals(
      deviceLabel("Mozilla Windows Chrome/130 Edg/130"),
      "Edge on Windows",
    );
    assertEquals(deviceLabel("Mozilla iPhone Safari/604"), "Safari on iOS");
    assertEquals(deviceLabel(null), "Unknown device");
    const now = Date.parse("2026-09-27T12:00:00Z");
    assertEquals(
      lastActive("2026-09-27T11:58:00Z", now),
      "Active 2 minutes ago",
    );
    assertEquals(lastActive("bad", now), "Activity time unavailable");
  });
});
