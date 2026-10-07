# Making b2c-app yours

## Get a copy

This repository is private during beta. If you have access, clone it to start
your project:

```bash
git clone https://github.com/udibo/b2c-app-starter.git my-app
```

Then, inside `my-app`, install and check it:

```bash
deno install
```

```bash
deno task check
```

```bash
deno task build
```

`deno.json` already carries the two settings a repository root needs.
`minimumDependencyAge` refuses a third-party release in its first three days,
which is when a compromised one is most often caught, while taking `@udibo/*`
releases the day they ship; the second gives the build the local `node_modules`
its Tailwind toolchain loads a native addon from. This repository's CI runs the
same install, check, build and `deno task test` on every change.

Try `deno task demo`, then follow the [README](README.md) to connect your
tenant.

## Rename

- **The service name.** `OTEL_SERVICE_NAME` is `udibo-b2c-app-starter` in `.env`
  and `b2c-app` in the `Dockerfile`; the image tag in the README's
  `docker build` is `b2c-app`.
- **The local database.** `POSTGRES_DB` in `compose.yaml` and the database in
  `.env`'s `DATABASE_URL` are both `b2c_app`. Change them together.
- **Your permission.** `notes:publish` is `PUBLISH_PERMISSION` in
  `routes/api/main.ts` and appears in the README's tenant setup.

## Replace

- **`db/schema.ts`, `data/`, and `db/migrations/`.** The notes are examples.
  Write your tables, delete the committed migrations, and generate yours with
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

Delete `demo.ts`, `demo.test.ts`, the `demo` task and permission set in
`deno.json`, and `demo.test.ts` from the `test` task. The application does not
import them. Keep `app.test.ts` and its fake-tenant tests.

## Keep

- **`oauth2/` and `routes/auth/`.** Hosted sign-in and sign-up through the BFF;
  `oauth2/assurance.ts` is the reauthentication check a sensitive action needs.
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
read from UserInfo, and the notes and their publish gate. They need a running
Postgres — `docker compose up -d` — and nothing else. Grow them with your
routes.

The fake answers what an app asks a tenant for — sign-in, introspection,
UserInfo, memberships and `/api/check` — and Udibo runs one contract suite
against both it and the real identity service, so the two answer alike. It also
models the account API used by the demo. It does not send email, provide hosted
account pages, or complete a second factor; test those flows against a real
tenant. Notification email remains refused in the demo, including after
reauthentication.

## What is where

```text
demo.ts              # removable local demo bootstrap
config.ts            # the six environment values, read once at startup
oauth2/
  server.ts          # server-only: discovery client + BFF + introspection resource server
  assurance.ts       # achieved MFA and five-minute freshness policy
  browser-client.ts  # browser-safe: the BffClient for the React provider
udibo/
  tenant-api.ts      # the UserInfo read, with the caller's own token
  account-api.ts     # metadata, sessions and linked accounts, same token
  account-links.ts   # the pages that stay hosted, and the sign-up entry point
db/
  schema.ts          # this app's own tables — replace them with yours
  mod.ts             # the Drizzle client on DATABASE_URL
  migrate.ts         # applies db/migrations            -> deno task db:migrate
  migrations/        # generated by `deno task db:generate <name>`
data/
  notes.ts           # this app's domain rows, on Postgres
  notification-email.ts # subject-owned contact setting, separate from identity
  session-store.ts   # the BFF's sessions, encrypted in the sessions table
routes/
  main.ts            # root server middleware (logging)
  main.tsx           # root layout — <OAuth2Provider> wraps the app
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
