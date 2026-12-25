# B2C app starter

A personal notes app on React Router, Hono and Postgres that signs people in
through your Udibo Identity tenant. Connect your tenant, then replace the notes
with your product's data.

[Set up your tenant](#set-up-your-tenant) · [Run locally](#run-it) · [Make it yours](#make-it-yours) · [Walkthrough](https://www.udibo.com/docs/identity/b2c-app-template)

## What you get

- **Sign-in on your tenant's hosted pages.** Sign-up, passwords, two-factor and
  social sign-in happen there, so this app renders no credential form.
  **Get started** opens sign-up inside the same sign-in, so a new account lands
  back here signed in. The session lives on the server, sealed in this app's
  Postgres behind an HttpOnly cookie, and tokens never reach the browser. It
  survives a restart, and signing out ends it here and at your tenant, so the
  next sign-in asks again. A signed-in page renders signed in before JavaScript
  runs.
- **A notice during a support session.** If your application turns on support
  sessions, a person on your team who is signed in as someone in the Udibo
  dashboard can open this app as them. The session's `act` claim names who is
  acting, the page session carries it as `actor`, and every signed-in page
  shows a notice. The session ends when the support session does. Read `actor`
  to limit what support may do here.
- **Each person's notes, and nobody else's.** Notes are keyed to the signed-in
  account's subject. Another person's note answers `404`, exactly like one that
  does not exist, on every route that takes an id.
- **A verified-email gate.** Creating, editing and deleting a note wait until
  the address is verified. The app asks your tenant on each write, and a missing
  answer counts as unverified.
- **A permission checked on every request.** Publishing needs `notes:publish`,
  read from the request's own token rather than the copy the session took at
  sign-in, so a role assigned after sign-in applies on the next request.
- **Recent two-factor before a sensitive change.** Reading or changing the
  notification address needs a two-factor sign-in within the last five minutes;
  otherwise the app offers **Confirm your identity**, which signs in again at
  your tenant asking for exactly that.
- **An account area in your own pages.** Profile and a display-name
  preference, notification settings, signed-in devices with sign-out, and linked
  sign-in accounts with disconnect. Each one calls your tenant with the person's
  own token, never a credential of the app's.
- **Pages to build on.** A landing page, Notes, note detail and Settings, with
  empty, error and retry states, light and dark themes, and forms that work
  without JavaScript.

Three flows stay on your tenant's hosted pages and this app links to them:
changing a password, setting up two-factor and connecting another sign-in
account. Revoking a connected app and resending a verification email are hosted
too. A person's name and sign-in email are changed from your tenant's
dashboard; the notification address here is this app's own setting and never
changes them.

## What you need

- Node.js 26 and pnpm.
- A Postgres database. With Postgres running locally, use
  `createdb -h localhost -U postgres b2c_app` once or point `DATABASE_URL`
  at an existing empty database. The example uses `postgres:postgres@localhost:5432`.
- A Udibo Identity tenant. [Create an account](https://www.udibo.com/create-account),
  then create a tenant from the dashboard.

## Set up your tenant

In your tenant's dashboard (`/identity/{tenantId}`):

1. **Build → Applications → Create application**: first-party,
   confidential, grants `authorization_code` and `refresh_token`, opaque access
   tokens, redirect URI `{APP_ORIGIN}/auth/callback` and post-logout redirect URI
   `{APP_ORIGIN}/` (locally, `http://localhost:8008/auth/callback` and
   `http://localhost:8008/` with environment `development`). Under
   **Who signs in?**, choose **Anyone with an account**, so
   nobody is asked which organization to use this app with. Notes belong to a
   person and this app reads no organization, so the question would change
   nothing for them. Create a client secret and keep both values.
2. **Access → Permissions**: register `notes:publish`.
3. **Access → Roles**: create a role carrying `notes:publish`, and
   assign it to whoever may publish.
4. **Sign-in → Sign-up**: leave sign-up open. Under **Sign-in → Methods**,
   turn on whichever of social sign-in, passwordless and two-factor you want
   people to meet. None of them changes this app.

## Run it

A new tenant's sign-up starts closed. Set **Sign-in → Sign-up** to **Open** first,
or **Get started** can't create an account.

```bash
pnpm install --frozen-lockfile
pnpm env:init
```

`pnpm env:init` creates `.env` from `.env.example` and leaves an existing
file untouched. It generates a fresh
`SESSION_SECRET` for this app. Check `DATABASE_URL` and fill in the tenant
settings below before starting the server. Keep `.env` out of Git.

```bash
pnpm db:migrate
pnpm dev                # http://localhost:8008
```

| Variable              | Value                                                                                           |
| --------------------- | ----------------------------------------------------------------------------------------------- |
| `UDIBO_ISSUER`        | Your tenant's issuer origin, `https://<tenant-id>.udibo.com`                                    |
| `APP_ORIGIN`          | This app's origin; its registered callback is `{APP_ORIGIN}/auth/callback`                      |
| `UDIBO_CLIENT_ID`     | The application's client ID                                                                     |
| `UDIBO_CLIENT_SECRET` | Its client secret                                                                               |
| `DATABASE_URL`        | The Postgres this app keeps its notes, notification addresses and sessions in                   |
| `SESSION_SECRET`      | At least 32 bytes of entropy that seals sessions and sign-ins in progress; `new,old` rotates it |
| `PORT`                | Optional. Where the server listens; `8008` by default                                           |

Startup lists missing or malformed settings. Use HTTPS for both `APP_ORIGIN`
and `UDIBO_ISSUER`. Local development also accepts HTTP on `localhost`, its
subdomains, `127.0.0.1` and `[::1]`. Generate a session secret with
`node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`.
To rotate it without signing everyone out, set `SESSION_SECRET=<new>,<old>`:
new sessions use the first, existing ones still open under the second, and after
14 days (the session lifetime) you can drop the old one.

A sign-in in progress (between **Sign in** and your tenant's redirect back)
is kept in an encrypted cookie in the browser, not on the server: any
instance with the same `SESSION_SECRET` finishes a sign-in another one
started, a deploy mid sign-in loses none, and a browser holds at most three
at once. Its key comes from the first entry, so a sign-in started before a
rotation and finished after it fails and the person signs in again. While
instances with the old and the new first entry serve at once, as in a rolling
deploy, a sign-in that starts on one and finishes on another fails on every
retry until every instance has the new order.

When several instances refresh one session's tokens at the same moment,
`server/session-store.ts` lets one of them refresh under a Postgres advisory
lock and hands the others its result, so the session's refresh token is spent
once. A request that waits longer than `refreshLockWaitMs` (5 seconds) for
another instance's refresh answers `502` and keeps the session; the next
request retries.

Each refresh in flight holds one database connection for as long as it waits
plus the token exchange: up to 5 seconds of waiting, and up to about 30
seconds of exchange when the tenant's discovery document is not cached yet.
Refreshes hold at most half the pool, so the rest stays free for the
refreshes' own reads and writes and for every other request. The pool opens
at most 10 connections per instance (the `pg` default), so 5 sessions refresh
at once and the next waits its turn within the same 5 seconds before it
answers `502`. If you expect more, pass a larger `max` to the pool in
`server/db/client.ts`, within what your Postgres allows across every instance.
A query that finds every connection busy fails after 10 seconds instead of
waiting forever; `connect`'s `connectionTimeoutMs` in the same file sets that.

Choose **Get started**, create an account, and verify your email before
creating a note. Open a note to edit, publish or delete it; publishing needs the
role from step 3, and refreshing the page after it is assigned is enough.
**Settings → Notifications** asks you to confirm your identity with two factors
first. Sign in from a second browser to see both devices under **Settings →
Security**, then sign the other one out.

## Deploy it

Any host that runs Node 26 and reaches Postgres works:

```bash
pnpm install --frozen-lockfile
pnpm build
DATABASE_URL=<postgres url> pnpm db:migrate   # a release step, before traffic
node build/server/index.js                     # with the variables above set
```

Register the production origin on your tenant first: its
`{APP_ORIGIN}/auth/callback` redirect URI and its `{APP_ORIGIN}/` post-logout
redirect URI. `/healthz` answers `ok` without contacting your tenant or
database. Cookies are `Secure` whenever `APP_ORIGIN` is `https`, and an
unexpected error answers a bare `500` with the detail kept in the server log.

## Test it

```bash
pnpm test
```

The server tests create a throwaway `test_<hex>` schema in the Postgres
`TEST_DATABASE_URL` (else `DATABASE_URL`) names, apply the migrations, and drop
it afterwards; the page tests need nothing. `pnpm check` runs the linter, the
formatter check and the type checker.

## Make it yours

- Change the name, headline, tagline and support address in `app/brand.ts`.
  Swap the mark in `app/components/logo.tsx` and `public/favicon.svg`.
- Edit `--accent` and `--accent-ink` in both colour schemes in `app/app.css`.
  Tailwind uses them for links, buttons and focus rings. Check contrast in
  both modes. Restyle shared controls in `app/components/ui.tsx`.
- Start with `app/routes/home.tsx` for the landing page. Replace its
  `Illustration` or remove it and its import. If you change the artwork,
  update the decorative SVG check in `app/routes/shell.test.tsx`.
  The signed-in layout lives in
  `app/routes/shell.tsx`.
- `server/db/schema.ts` holds the tables. Replace `notes` with yours, keep a
  subject on every row, filter every statement that names a row by it, and run
  `pnpm db:generate` for a migration.
- `server/api.ts` is where authorization happens: the subject scoping, the
  verified-email gate, the publish permission and the fresh two-factor check.
  Keep them and their tests when you change it. A page that hides a button does
  not protect the API.
- `server/session-store.ts` and the `sessions` table go together; nothing in
  them is specific to notes.
- `pnpm-workspace.yaml` refuses any dependency version published less than
  three days ago, `@udibo/oauth2` included: when you raise a version, pick a
  release at least that old, then commit the updated `pnpm-lock.yaml`.
- Delete `LICENSE`, or replace it with your own if you plan to open-source
  your project. This starter is MIT-0, so you owe Udibo no attribution, and a
  private project needs no license file: without one, your code stays all
  rights reserved.
