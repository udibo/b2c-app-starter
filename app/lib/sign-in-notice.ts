/** What the landing page says when a sign-in came back without completing. */
export const SIGN_IN_FAILED = "Sign-in did not complete. Please try again.";

/** The notice for `?sign-in=failed`, or `null`. */
export function signInNotice(params: URLSearchParams): string | null {
  return params.get("sign-in") === "failed" ? SIGN_IN_FAILED : null;
}
