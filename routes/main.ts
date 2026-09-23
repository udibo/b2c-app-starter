/**
 * Root server middleware. Kept thin — request logging only. The integration
 * lives in the nested route groups: `routes/auth/` (the BFF) and `routes/api/`
 * (this app's own API, including the account relay behind `/api/account*`).
 * Sign-in and sign-up live on your tenant's hosted pages; so do the account
 * flows that hand over a credential and the two with no caller-relative
 * endpoint, and `udibo/account-links.ts` says which and why.
 *
 * @module
 */

import { Hono } from "hono";
import type { AppEnv } from "@udibo/juniper/server";
import { requestLogger } from "@udibo/oauth2/hono/log";

const app = new Hono<AppEnv>();

app.use(requestLogger());

export default app;
