# Making b2c-app yours

## Get a copy

This repository is private during beta. If you have access, clone it:

```bash
git clone https://github.com/udibo/b2c-app-starter.git my-app
```

Its `deno.json` already carries the two settings Deno accepts only at a
repository root. Keep them:

```json
"minimumDependencyAge": { "age": "P3D", "exclude": ["jsr:@udibo/*"] },
"nodeModulesDir": "auto"
```

The first refuses a third-party release in its first three days, which is when a
compromised one is most often caught; the second gives the build the local
`node_modules` its Tailwind toolchain loads a native addon from.

Then, inside `my-app`, install it, check it and build it:

```bash
deno install
```

```bash
deno task check
```

```bash
deno task build
```

The repository's GitHub Actions workflow runs these three steps and the tests on
every push to `main`, so they are what a copy can do.

Try `deno task demo`, then follow the [README](README.md) to connect your
tenant.

## Rename

- **The service name.** `OTEL_SERVICE_NAME` is `udibo-b2c-app-starter` in `.env`
  and `b2c-app` in the `Dockerfile`; the `dev` and `build` tasks in `deno.json`
  export their own (`dev`, `build`), which win over `.env`. The image tag in the
  README's `docker build` is `b2c-app`.
- **The local database.** `POSTGRES_DB` in `compose.yaml` and the database in
  `.env`'s `DATABASE_URL` are both `b2c_app`. Change them together.
- **Your permission.** `notes:publish` is `PUBLISH_PERMISSION` in
  `routes/api/main.ts` and appears in the README's tenant setup.

## Replace

- **`db/schema.ts`, `data/`, and `db/migrations/`.** The notes are examples:
  list, create, edit, publish and delete, each scoped to the person. Write your
  tables, delete the committed migrations, and generate yours with
  `deno task db:generate initial`. Keep two shapes: the `sessions` table and
  `data/session-store.ts`, which the BFF keeps your people's sessions in, and
  the rule that a row belongs to a **subject**, the person's id from their
  token, never to an email address or a name they can change.
- **`routes/index.tsx` and `routes/notes/`.** Replace the landing and notes
  pages with your product. `routes/settings/` contains profile, notifications
  and security. Keep its account area if you want one.
- **`components/app-shell.tsx`.** Update the navigation and account menu.
  `components/ui.tsx` and `main.css` carry the reusable neutral design.
- **`brand.ts`.** Set your name, tagline and support address; replace
  `components/logo.tsx` and `public/favicon.svg` for your own mark.

## Delete once you have a tenant

Delete `demo.ts`, `demo.test.ts`, `db/seed.ts`, the `demo` and `db:seed` tasks
and the `demo` permission set in `deno.json`, and `demo.test.ts` from the `test`
task. The application does not import them; `db/seed.ts` writes the demo's
example notes, and nothing else creates a note a person did not write. Keep
`app.test.ts` and its fake-tenant tests.

## Keep

- **`oauth2/` and `routes/auth/`.** Hosted sign-in and sign-up through the BFF;
  `oauth2/assurance.ts` is the reauthentication check a sensitive action needs.
- **`oauth2/session-page.ts`.** Each page request reads its session on the
  server, so a signed-in page renders signed in without JavaScript. It passes
  the page the person's id and username and nothing else from the session. If
  you show more, add display fields to `displayState`; never a token or a cookie
  value, and never something the page then authorizes from. Authorization stays
  in `/api`.
- **`udibo/`.** Profile, account metadata, sessions and linked accounts, all
  read and written with the person's own token — no machine credential, and no
  user id on any request.
- **`config.ts`.** A missing value fails the boot, not the first request that
  needed it.
- **`data/session-store.ts` and the `sessions` table.** Sessions in your
  database, encrypted under `SESSION_SECRET`, so a restart keeps people signed
  in and sign-out ends the session on the server. Replace the store only with
  one that keeps those two properties.

## Production configuration

Put development secrets in `.env.local`; keep `.env` limited to non-secret local
defaults. Production uses environment variables and `deno task serve:prod`.
Preserve `/healthz`, the container's unprivileged user and its health check.
`production.test.ts` runs the production task with a failing test loader and an
unknown page, and verifies that private error details and server file paths do
not reach the response.

## Tests

Keep `app.test.ts`: `deno task test` runs this starter's own tests, and they
come with the fork. They start the app against a fake tenant from
`@udibo/oauth2/testing`, on a throwaway database created on `DATABASE_URL`'s
server, and cover sign-in and the sessions that survive a restart, the profile
read from UserInfo, and the notes: that a person starts with none, that only
their owner can edit or delete one — another person's answers as an unknown id
does — that writing needs a verified address, and the publish gate. They need a
running Postgres — `docker compose up -d` — and nothing else. Grow them with
your routes.

The fake answers what an app asks a tenant for — sign-in, introspection,
UserInfo, memberships and `/api/check` — and Udibo runs one contract suite
against both it and the real identity service, so the two answer alike. It also
models the account API used by the demo. It does not send email, provide hosted
account pages, or complete a second factor; test those flows against a real
tenant. Notification email remains refused in the demo, including after
reauthentication.

## Leaving

What your people rely on lives in two places:

- **In your tenant:** the people (profile, verified-email state, both metadata
  buckets and linked sign-ins), the permission `notes:publish`, the roles
  carrying it, and who holds each. The dashboard's **Export** page, **Download
  directory export**, returns all of it in one NDJSON file: `user`,
  `user_identity`, `permission`, `organization_role` and `role_assignment`
  records. It holds no password hashes; the
  [export guide](https://www.udibo.com/docs/identity/export) says what it does
  and does not carry, and what to plan for sign-in after a move.
- **In this app's own database:** every note and each person's notification
  address, keyed by the person's subject, the user id your tenant issues. It is
  your Postgres; `pg_dump` takes it. The `sessions` table holds only signed-in
  browsers, so leaving it behind just signs people out.

A move keeps your notes and needs the new identity provider to issue the same
subject for each person, or a mapping from your tenant's user ids to its own.

## What is where

```text
demo.ts              # removable local demo bootstrap
config.ts            # the six environment values, read once at startup
oauth2/
  server.ts          # server-only: discovery client + BFF + introspection resource server
  assurance.ts       # achieved MFA and five-minute freshness policy
  session-page.ts    # server-only: reads the session for each page, display fields only
  browser-client.ts  # browser-safe: the BffClient for the React provider
udibo/
  tenant-api.ts      # the UserInfo read, with the caller's own token
  account-api.ts     # metadata, sessions and linked accounts, same token
  account-links.ts   # the pages that stay hosted, and the sign-up entry point
db/
  schema.ts          # this app's own tables — replace them with yours
  mod.ts             # the Drizzle client on DATABASE_URL
  migrate.ts         # applies db/migrations            -> deno task db:migrate
  seed.ts            # the demo's example notes          -> deno task db:seed
  migrations/        # generated by `deno task db:generate <name>`
data/
  notes.ts           # this app's domain rows, on Postgres
  notification-email.ts # subject-owned contact setting, separate from identity
  session-store.ts   # the BFF's sessions, encrypted in the sessions table
routes/
  main.ts            # root server middleware (logging, the session read) and loader
  main.tsx           # root layout — <OAuth2Provider> wraps the app, seeded from the loader
  index.ts           # signed-in landing redirect and sign-up URL
  index.tsx          # signed-out landing, rendered before JavaScript
  [...].tsx          # Page not found
  healthz.ts         # the container health check: ok, with no tenant or database call -> /healthz
  notes/             # guarded list, composer and note detail
  settings/          # guarded profile, notifications and security pages
  auth/main.ts       # the BFF's browser endpoints        -> /auth/*
  api/main.ts        # this app's protected API            -> /api/*
main.ts, main.tsx    # auto-generated by `deno task build`
compose.yaml         # a local Postgres                  -> docker compose up -d
Dockerfile           # the production image              -> docker build
production.test.ts   # the production task hides server error details
drizzle.config.ts    # where db:generate reads the schema and writes migrations
```

There are no sign-in, sign-up, password or two-factor pages here — those are
your tenant's, on your tenant's host, under your branding. The account screens
**are** here, because the tenant's account API answers them for the person's own
token and a consumer product's account area is part of the product.
