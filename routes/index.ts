/**
 * Server loader for the account page. It hands the browser the tenant-hosted
 * URLs the page links to, composed from `UDIBO_ISSUER` — which is server
 * configuration, so the signed-out page can offer "Create an account" without
 * the issuer being a value the client bundle carries.
 *
 * @module
 */

import { accountLinks } from "@/udibo/account-links.ts";

import type { AccountLoaderData } from "./index.tsx";

export function loader(): AccountLoaderData {
  return { accountLinks: accountLinks() };
}
