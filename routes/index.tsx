import type { AnyParams, RouteProps } from "@udibo/juniper";
import { APP_NAME, pageTitle, TAGLINE } from "@/brand.ts";
export interface LandingData {
  signUp: string;
}
export default function Landing(
  { loaderData }: RouteProps<AnyParams, LandingData>,
) {
  return (
    <main
      id="main"
      className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-6 py-16 md:py-24"
    >
      <title>{pageTitle()}</title>
      <div className="flex flex-col gap-5">
        <p className="font-medium text-ink-muted">{APP_NAME}</p>
        <h1 className="max-w-[24ch] text-balance text-4xl font-semibold tracking-tight md:text-5xl">
          A place for your next idea
        </h1>
        <p className="max-w-[48ch] text-lg text-pretty text-ink-muted">
          {TAGLINE}{" "}
          Write something down, come back to it, and publish when you are ready.
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <a
          href={loaderData.signUp}
          className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 py-2 font-medium text-accent-ink hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Get started
        </a>
        <a
          href="/auth/login"
          className="inline-flex min-h-11 items-center rounded-md px-4 py-2 font-medium hover:bg-border/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Sign in
        </a>
      </div>
    </main>
  );
}
