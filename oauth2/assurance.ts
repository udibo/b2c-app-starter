/** Application policy for the credential on the current request. @module */
import type { TenantUser } from "./server.ts";

/** Unknown, future, stale or weaker evidence cannot authorize a sensitive contact change. */
export function hasFreshMfa(user: TenantUser): boolean {
  const verifiedAt = user.authTime;
  if (
    user.acr !== "urn:udibo:acr:mfa" ||
    typeof verifiedAt !== "number" || !Number.isSafeInteger(verifiedAt) ||
    verifiedAt < 0
  ) return false;
  const age = Math.floor(Date.now() / 1000) - verifiedAt;
  return age >= 0 && age <= 300;
}
