import type { ReactNode } from "react";
import { redirect } from "react-router";

import { HEADLINE, SUPPORT_EMAIL, TAGLINE, pageTitle } from "../brand.ts";
import { Illustration } from "../components/illustration.tsx";
import { Logo } from "../components/logo.tsx";
import { ButtonLink, Notice } from "../components/ui.tsx";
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
  const { notice } = loaderData;
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-6 sm:px-10">
      <header className="py-7">
        <Logo />
      </header>
      <main
        id="main"
        className="flex flex-1 flex-col items-center justify-center gap-10 py-10 md:flex-row md:justify-between md:py-16"
      >
        <div className="max-w-xl space-y-6 md:flex-1">
          <h1
            tabIndex={-1}
            className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl lg:text-6xl"
          >
            {HEADLINE}
          </h1>
          <p className="max-w-md text-lg text-pretty text-ink-muted">{TAGLINE}</p>
          {notice ? <Notice tone="danger">{notice}</Notice> : null}
          <div className="flex flex-wrap gap-3">
            <ButtonLink reloadDocument to={SIGN_UP_HREF}>
              Get started
            </ButtonLink>
            <ButtonLink reloadDocument to="/auth/login" variant="outline">
              Sign in
            </ButtonLink>
          </div>
        </div>
        <Illustration />
      </main>
      <footer className="border-t border-border py-6 text-sm text-ink-muted">
        Questions?{" "}
        <a
          href={`mailto:${SUPPORT_EMAIL}`}
          className="font-medium text-accent underline underline-offset-4"
        >
          {SUPPORT_EMAIL}
        </a>
      </footer>
    </div>
  );
}
