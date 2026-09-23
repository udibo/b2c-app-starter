/**
 * The BFF's browser-facing endpoints, mounted at `/auth/*`:
 * `/auth/login`, `/auth/callback`, `/auth/logout`, `/auth/session`, and
 * the server-pinned `/auth/reauthenticate` entry point.
 *
 * The React app never calls the tenant's authorization server directly — it
 * goes through these. `/auth/login` starts the authorization-code flow against
 * the endpoints discovery resolved for the tenant; `/auth/callback` exchanges
 * the code server-side and opens the session; `/auth/session` reports who is
 * signed in; `/auth/logout` clears the session and then — because
 * `rpInitiatedLogout` is on — sends the browser to the tenant's
 * `end_session_endpoint` so the login session behind it ends too.
 *
 * @module
 */

import { Hono } from "hono";
import { bff, reauthenticate } from "@/oauth2/server.ts";

const app = new Hono();
app.get("/reauthenticate", reauthenticate);
app.route("/", bff.routes());
export default app;
