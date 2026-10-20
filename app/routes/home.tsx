import type { ReactNode } from "react";
import { redirect } from "react-router";

import { APP_NAME, SUPPORT_EMAIL, TAGLINE, pageTitle } from "../brand.ts";
import { Logo } from "../components/logo.tsx";
import { Notice } from "../components/ui.tsx";
import { requestContext } from "../context.ts";
import { signInNotice } from "../lib/sign-in-notice.ts";
import type { Route } from "./+types/home";

/** Starts this app's own sign-in at the sign-up page, inside the same authorization request. */
export const SIGN_UP_HREF = "/auth/login?prompt=create";

export function meta(): Route.MetaDescriptors {
  return [{ title: pageTitle() }, { name: "description", content: TAGLINE }];
}

/** The public landing. A visitor with a session, live or ended, goes on to their notes. */
export function loader({ context, request }: Route.LoaderArgs): { notice: string | null } {
  const { session, sessionEnded } = context.get(requestContext);
  if (session.isAuthenticated || sessionEnded) throw redirect("/notes");
  return { notice: signInNotice(new URL(request.url).searchParams) };
}

export default function Home({ loaderData }: Route.ComponentProps): ReactNode {
  return (
    <main id="main" className="mx-auto flex max-w-3xl flex-col gap-8 px-6 py-16 md:py-24">
      <Logo />
      {loaderData.notice ? <Notice tone="danger">{loaderData.notice}</Notice> : null}
      <section className="space-y-5">
        <p className="font-medium text-ink-muted">{APP_NAME}</p>
        <h1 className="max-w-[24ch] text-4xl font-semibold tracking-tight text-balance md:text-5xl">
          A place for your next idea
        </h1>
        <p className="max-w-[48ch] text-lg text-pretty text-ink-muted">
          {TAGLINE} Write something down, come back to it, and publish when you are ready.
        </p>
        <div className="flex flex-wrap gap-3">
          <a
            href={SIGN_UP_HREF}
            className="text-accent-ink inline-flex min-h-10 items-center rounded-md bg-accent px-4 font-medium"
          >
            Get started
          </a>
          <a
            href="/auth/login"
            className="inline-flex min-h-10 items-center rounded-md border border-border bg-surface px-4 font-medium"
          >
            Sign in
          </a>
        </div>
      </section>
      <footer className="text-sm text-ink-muted">
        Questions? Write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
      </footer>
    </main>
  );
}
