# Why b2c-app is built this way

The reasoning behind this starter, kept out of the [README](../README.md) so
that one stays a quickstart. It is yours to keep, rewrite or delete.

## What the app actually does

- **Hosted sign-in and hosted sign-up through a BFF.** A confidential OAuth2
  client resolves your tenant's endpoints from
  `{UDIBO_ISSUER}/.well-known/oauth-authorization-server` (RFC 8414) and runs
  the authorization-code flow through `@udibo/oauth2`'s Hono BFF. Tokens live
  server-side behind an HttpOnly cookie and never reach the browser. The
  signed-out page's primary call to action starts the same flow with
  `prompt=create`, so "Get started" begins at your tenant's sign-up page and
  finishes on the callback that signed-in visitors use. The BFF explicitly
  allows `prompt` through `forwardedParams`; its scope stays server-configured.
- **Reads the person's profile from UserInfo, not from the token.** The name,
  the address and whether it is verified are **not** access-token claims — see
  _What a token tells you_ below. `GET /api/me` fetches them with the person's
  own token, once per request that needs them.
- **Builds the account area in its own screens, from the tenant's account API.**
  The person's metadata, the devices they are signed in on and the external
  accounts they can sign in with are all read and written with the person's own
  access token, through this app's own `/api/account*` routes
  (`udibo/account-api.ts`). No hosted page, no machine credential, no scope, no
  dashboard seat, and no subject anywhere on the request: the person's token is
  the whole authority, which is why every call in that module takes an
  `authorization` value and none takes a user id.
- **Renders the tenant's refusals as answers, not as its own faults.** The
  session you asked to end is the one you are using (`current_session`), the
  account you asked to disconnect is your last way in (`last_method`), the
  shared attempt budget is spent — each comes back with the tenant's status and
  `reason` for the UI to say out loud. Anything else is a `502`, because the
  person cannot fix it and must not be told they can. A read has no refusal of
  the first kind at all: it answers the caller's own data or it is this app
  being wrong about the tenant — a scope this app forgot to request, say, which
  the suite drives and which must never arrive as an empty profile.
- **Links out only where it must.** One link covers the three flows an
  application must never run itself — changing a password, enrolling or removing
  a second factor, and starting a link to an external account — because each
  ends with a secret or another provider's redirect, which is the whole reason
  hosted sign-in exists. Two more cover what the account API does not answer at
  all: revoking a third-party grant, and resending a verification email. All
  three carry `return_to`: security and connected apps return to
  `/settings/security`, and email verification returns to the app origin. The
  hosted pages honour it: their header renders a "Continue to" link back here.
  It is a way back, not a redirect — the person finishes on the hosted page and
  chooses to return. A value your tenant has no registration for is dropped
  rather than followed, and the header offers your registered application
  instead.
- **Gates writing on a verified address.** Creating, editing and deleting a note
  each refuse unless the tenant says the address is proven, and point at the
  hosted page that resends the link. A missing claim counts as unverified.
- **Keys its own rows to the `sub` claim.** In a consumer product the subject is
  the whole authorization model: `GET /api/notes` answers with the caller's own
  notes, and a note belonging to somebody else answers `404` exactly as an
  unknown id does — on the read, the edit, the delete and the publish alike. The
  edit and the delete put the subject in the statement that writes, so a note
  that is not the caller's is never touched.
- **Unlocks a permission-gated capability from the `permissions` claim**
  ([`/docs/identity/permissions`](https://www.udibo.com/docs/identity/permissions)).
  Publishing reads the claim off the **introspected token**, never off the
  session copy the browser holds — see _Two answers, one of them stale_ below,
  because the difference is a newly authorized person being refused.
- **Signs out of your tenant, not just of itself.** `rpInitiatedLogout` is on,
  so `/auth/logout` clears this app's session and then sends the browser to your
  tenant's end-session endpoint. Without it the next sign-in is silent and the
  person is back in the app believing they had left.
- **Refuses a credential with no person behind it.** A machine credential
  authenticates fine and names an application rather than an account; every
  route under `/api` refuses it.
- **Refuses a credentialed request with no CSRF header.** The
  backend-for-frontend's session cookie is `HttpOnly` and `SameSite=Lax`, so a
  cross-site form post does not carry it — and the `x-csrf` header the toolkit
  requires by default sits behind that for what `SameSite` does not cover: a
  sibling subdomain counts as the _same_ site, and not every client honors the
  attribute. Leave both on.
- **Keeps the session cookie `SameSite=Lax`, not the toolkit's `Strict`.** A
  browser withholds a `Strict` cookie on the whole redirect chain coming back
  from your tenant. The Notes and Settings guards and the landing page read the
  cookie on that very request, so with `Strict` a person who signs in from
  `/notes` is sent to sign in again, and loops until the browser gives up. The
  same happens returning from your tenant's hosted pages and from confirming
  your identity. `Lax` rides a top-level navigation and still stays off a
  cross-site form post.

## Reauthenticate before a sensitive change

The notification-email example shows an application-owned operation that needs
recent MFA. This unverified contact preference is stored in this starter's
PostgreSQL database, keyed by the signed-in subject. It never changes the
identity sign-in or recovery address, and it sends no messages.

1. The app reads `GET /api/notification-email`. The API introspects the current
   credential and requires `acr === "urn:udibo:acr:mfa"` with an integer
   `auth_time` between now and 300 seconds ago.
2. On refusal, the page offers **Confirm your identity**. `/auth/reauthenticate`
   pins `max_age=300` and `acr_values=urn:udibo:acr:mfa` on the server. Browser
   query parameters cannot weaken them. It uses the ordinary BFF callback and
   the same DirectClient authorization-request storage.
3. The tenant runs its hosted sign-in and MFA policy. Optional enrollment may be
   declined; the requested ACR is only a preference, so the app keeps the form
   locked unless the returned credential actually proves MFA.
4. The form appears only after the protected read succeeds.
   `PUT /api/notification-email` checks the current credential again, so
   evidence that expires while the form is open cannot authorize the change.

`oauth2/assurance.ts` owns the small policy. It trusts current-request
introspection, which carries the same immutable authentication event as the ID
token, instead of the browser's cached session projection. Refresh cannot make
an old event fresh. Missing, future, fractional or weaker evidence is refused.
Tokens stay in the BFF and password/TOTP entry stays on the tenant's hosted
pages; existing account-management proof requirements still apply.

Keep the subject-scoped reads and writes when adapting this setting for your
product. Verify delivery addresses before sending sensitive notifications.

## What a token tells you, and what it does not

This is the trap a consumer app falls into, and the one design decision the
starter is built around.

An access token from your tenant carries the **subject**, the **username** and
the **`permissions`** claim. It does **not** carry the person's name, their
email address, whether that address is verified, or either metadata bucket.
Reading `user.email` off an introspection response gets you `undefined`, and a
gate written against `undefined` passes.

So the app makes a call. `GET {UDIBO_ISSUER}/api/oauth2/userinfo` with the
person's own access token returns the OIDC profile and email claims — the
`profile` and `email` scopes are requested for exactly this — and
`udibo/tenant-api.ts` reads `email_verified` strictly: **`true` or nothing**. A
scope you forgot to request produces a missing claim, and a missing claim must
never read as a proven address.

## Two answers, one of them stale

Entitlements reach this app twice over, and only one of the two is safe to
authorize from.

The **session projection** is what `/auth/session` hands the browser: a small
copy of the person, built once when the callback exchanged the code, and cached
with the session. Nothing refreshes it. Render from it — decide whether to grey
a button out, or show a name on a page the server renders — and never authorize
from it.

The **`permissions` claim on the introspected token** is what
`resourceServer.protect()` puts on the request, and with the opaque access
tokens your tenant issues by default it is resolved when the token is
introspected rather than when it was minted. So a permission granted a minute
ago is already in it: this app's Publish route answers `200` for somebody whose
cached projection still says no, with no second call and no fresh sign-in. Its
suite pins exactly that pair.

Two things change that, and both are worth knowing before you rely on it:

- **A JWT access token carries a frozen copy.** Set an application's token
  format to JWT and the claim is computed once, at issuance, and stays that way
  until the credential refreshes. Then it really is as old as the token.
- **The claim is an answer about the credential, not about the person.** It is
  resolved for whatever scope the credential names — which for a consumer app is
  the tenant, and for a credential naming an organization is that organization
  plus tenant-wide roles.

`POST {UDIBO_ISSUER}/api/check` is therefore deliberately **not** in this
starter. It is the instrument for a question the claim cannot answer — another
organization, or a resource-level grant that never rides a token — and a
consumer product asks neither. Reach for it when you add either, or when you
move to JWT access tokens; asking it here would be a round trip that cannot
change an answer.

## The account area this app builds, and the contracts under it

Three screens, all of them this app's own markup, all of them reading and
writing on `{UDIBO_ISSUER}` with the person's own access token. The endpoints
are caller-relative: they take no subject, no user id and no tenant, they need
no scope and no dashboard seat, and a machine credential is refused outright.
`udibo/account-api.ts` is the whole client.

- **Preferences** — `GET /api/account` and `PATCH /api/account`, the person's
  `userMetadata`. The patch **merges**: a key it does not name is left alone and
  a key set to `null` is deleted, so two screens editing different keys do not
  overwrite each other and no screen has to read-modify-write the bucket. Put
  sign-up answers an application must read in `userMetadata`; admin-owned
  `metadata` is a separate bucket the account endpoint never returns. Neither
  rides a token, which is why this is a call and not a claim.
- **Where you're signed in** — `GET /api/account/sessions`,
  `DELETE /api/account/sessions/{sessionId}` and
  `POST /api/account/sessions/revoke-others`. The `current` marker is the login
  **this credential was issued from**, not a device heuristic: two credentials
  belonging to the same person list the same rows and disagree about which one
  is current. Ending the current one is refused with `current_session` — that is
  sign-out, and `/auth/logout` already does it — and `revoke-others` is refused
  with `current_session_required` rather than becoming a global sign-out when
  that login has already ended. Revoking a login invalidates the tokens it owns
  immediately, so the device behind it is refused on its very next call;
  third-party grants that merely originated there keep their own lifetime. Every
  mutation here spends from one 30-per-minute budget per person, shared with the
  hosted security page.
- **Linked accounts** — `GET /api/account/linked-accounts` and
  `DELETE /api/account/linked-accounts/{identityId}`. The list carries a linked
  account whose provider is turned off, because the person can still see and
  remove it, and `hasPassword` beside it, because the tenant refuses to remove
  the person's **last** usable way in (`last_method`) and a disabled provider is
  not another one. Disconnecting notifies the owner.

Neither `DELETE` needs a request body, and this app sends none. An empty body is
accepted too, so a client that sends one on every request does not need an
exception for these two.

## What this app cannot do yet

- **Change a name or email address.** The account API and the hosted profile
  page edit only user-owned metadata. Names and addresses remain
  administrator-only through the management API; self-service identity edits are
  not available yet.
- **Start linking an external account.** Your tenant supports it and this app
  does not wire it: the linked-accounts list carries `connectable`, and an
  application sends the person to `/auth/social/{key}?intent=link&return_to=…`
  on the tenant host, which confirms on the hosted security page and returns
  with `link=<outcome>` — see the social login guide's _Connecting an account
  from your application_. This app's settings page links the hosted security
  page for it instead.
- **Change a password or enrol a second factor.** Both hand over a credential,
  which is the one thing hosted sign-in exists to keep off your origin. Same
  hosted page, and this app links to it saying so.
- **Revoke a third-party grant.** `/connected-apps` has no caller-relative
  endpoint, so that page stays hosted and this app links to it.
- **Resend a verification email.** No caller-relative endpoint either, so the
  write gate's refusal links the hosted profile page rather than offering a
  button of its own.

Sign-up is not among them: `/auth/login?prompt=create` forwards OIDC's
`prompt=create` to the authorization endpoint, which sends a signed-out person
to your tenant's sign-up page carrying the same authorization request, so the
account they create finishes that request instead of starting a new one. An
already-signed-in person is sent on as if no prompt were given.

For a sensitive action owned by this application, use the
[reauthentication example](#reauthenticate-before-a-sensitive-change) above. The
authorization request asks for recent MFA, tenant policy governs the hosted
interaction, and the app verifies the achieved claims before allowing the
action.

The root middleware uses `requestLogger()` from `@udibo/oauth2/hono/log`.
Request and response lines retain paths and parameter names while redacting
every query value, including callback `code` and `state`. Configure proxy and
tracing logs separately.

## Sessions that survive a restart

The BFF keeps its sessions in this app's own `sessions` table, through
`data/session-store.ts`, rather than in the toolkit's encrypted cookie. The
cookie-only store needs no database, and that is the whole of its appeal: its
`destroy` cannot end a session, because the cookie _is_ the session and a copy
of it keeps working until it expires — sign-out clears one browser and nothing
else, and a deployment cannot end a session it has learned is compromised. A row
in your database can be deleted, so here sign-out is a server-side fact, a
restart keeps everyone signed in, and every instance on the database answers the
same cookie. The table is built so that reading it gains an attacker little: the
cookie value is a 256-bit random secret stored only as its SHA-256, so the rows
cannot be turned into working cookies, and the session — tokens, claims and all
— is one AES-256-GCM ciphertext under a key derived from `SESSION_SECRET` with a
fresh nonce per write, bound to its own row, so the rows cannot be turned into
tokens either. `SESSION_SECRET` accepts a list so the key can rotate without a
sign-out: the first entry seals, every entry opens, and the old one can go once
the 14-day session lifetime has passed. Expired rows are simply ignored by every
read and purged on the next sign-in, so there is no job to schedule.
Reauthentication uses the same store: `/auth/reauthenticate` only starts the
stronger authorization request, and the ordinary callback that finishes it
writes the new session into this table like any sign-in.

## Product pages

The landing renders before JavaScript and starts sign-up through the BFF. Cookie
presence directs navigation to Notes; it is not an authorization decision. Notes
and settings are guarded for navigation, and every API request independently
checks the current credential. The shell loads profile data through `/api/me`.

A signed-in page also renders on the server. The root middleware
(`oauth2/session-page.ts`) calls `bff.readSession(c)`, which answers what
`GET /auth/session` answers the browser: whether the session is live, and who it
is for. A session past its lifetime, or one whose row is gone, reads as signed
out. The root loader returns that state, and `routes/main.tsx` passes it to the
provider as `initialState`, so the first response carries the shell and the
person's name, and a cookie whose session ended gets "Your session ended" with a
Sign in link rather than a blank shell. The state is display-only: the person's
id and username, whether a session is live, and when its access token lapses. It
carries no token, no cookie value and no copy of the entitlements, and nothing
authorizes from it — `/api` still introspects the token on every request. Pages
built from it are sent `Cache-Control: private, no-store`.

Pages distinguish loading, failure and empty data. Mutations keep the draft on
failure, prevent duplicate submissions, and announce their results. A refused
value shows its error in its field and moves focus there. Deleting a note, and
the destructive device and sign-in-method actions, require confirmation; after a
row is removed, focus moves to the row that took its place, or to the list
heading. Opening a note moves focus to its title. Account refusals map stable
reason codes to product copy. Internal diagnostics and permission explanations
stay out of the product interface, and an unknown address answers 404 with a
page that links home.
