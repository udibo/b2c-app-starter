# Consumer app starter

A personal notes app on Deno, React and Postgres. Try it without an account,
then connect your own identity tenant and replace the example notes with your
product's data.

![The signed-in Notes page, as `deno task demo` serves it: a title field with a Create note button above two draft notes, under a header with Notes and Settings links and the signed-in person's name.](docs/screenshot.png)

## What you get

- **A demo that needs no account.** `deno task demo` runs the app against a
  stand-in identity tenant on your machine, with one person who may publish and
  one who may not.
- **Sign-in on your tenant's hosted pages.** Sign-up, passwords, two-factor and
  social sign-in happen there, so this app renders no credential form. The
  session lives on the server, encrypted in this app's Postgres behind an
  HttpOnly cookie. It survives a restart, and signing out ends it. A signed-in
  page renders signed in before JavaScript runs.
- **Each person's notes, and nobody else's.** Notes are keyed to the signed-in
  account. Another person's note answers `404`, the same as one that does not
  exist.
- **A verified-email gate.** Creating, editing and deleting a note wait until
  the address is verified. The app asks your tenant on each write, and a missing
  answer counts as unverified.
- **A permission checked on every request.** Publishing needs `notes:publish`,
  read from the request's own token, not from the copy of the session the
  browser holds. With your tenant's default access tokens, a role assigned after
  sign-in applies on the next request.
- **Recent two-factor before a sensitive change.** Reading or changing the
  notification address requires a two-factor sign-in within the last five
  minutes. Otherwise the app offers to confirm it.
- **An account area in your own pages.** Profile, notification settings,
  signed-in devices with sign-out, and linked sign-in accounts with disconnect.
  Each one calls your tenant with the person's own token.
- **Pages to build on.** A public landing page, Notes, note detail and Settings,
  with loading, empty, error and retry states and a theme that follows the
  visitor's light or dark setting. Your product name, tagline and support
  address live in `brand.ts`, your mark in `components/logo.tsx`, and your
  colors in `main.css`.
- **Two deploy paths.** A Dockerfile that runs as an unprivileged user with a
  health check, and the steps for Deno Deploy. A missing setting stops the app
  at startup.
- **Tested.** `deno task test` runs this app's own suite against a stand-in
  identity tenant and a throwaway Postgres database, with Docker and no account.
  This repository's GitHub Actions workflow runs `deno task check`,
  `deno task build` and `deno task test` on every push to `main` and every pull
  request; the runs are at
  [github.com/udibo/b2c-app-starter/actions](https://github.com/udibo/b2c-app-starter/actions).
  Upstream, where the starter is developed, its access checks are also
  mutation-tested: each listed check is broken on purpose, and the build fails
  unless a named test catches the break.

Your tenant adds the rest of the sign-in experience with no change to this code:
[social sign-in](https://www.udibo.com/docs/identity/social-login) with Google,
GitHub, Discord, Apple or any OIDC provider,
[email codes and magic links](https://www.udibo.com/docs/identity/passwordless),
[authenticator-app two-factor](https://www.udibo.com/docs/identity/mfa) with
recovery codes, and
[extra sign-up fields](https://www.udibo.com/docs/identity/signup-fields). Turn
any of them on in your tenant and this app changes not at all. What the app does
with the credential it gets back is the part worth reading, in
[`docs/why.md`](docs/why.md#what-the-app-actually-does).

Not here yet: your tenant's account API does not let a person change their own
name or email address, so this app has no control for either. Changing a
password and setting up two-factor happen on your tenant's hosted pages, which
this app links to. Starting to link a new sign-in account is not wired in.

## Try it locally

With Deno and Docker installed, run these commands from your copy:

```bash
deno install
```

```bash
docker compose up -d
```

```bash
deno task demo
```

Open the printed loopback URL and choose **Sign in**. The task builds the app,
creates a separate `b2c_app_demo` database, applies its migrations, writes the
example notes from `db/seed.ts` into it, and runs against a local stand-in Udibo
Identity tenant. No account or client credentials are needed. The example notes
exist only in the demo: the app never creates a note on its own, so a new
account on a real deployment starts with none.

| Persona         | What to try                                                                                                       |
| --------------- | ----------------------------------------------------------------------------------------------------------------- |
| `ada` (default) | Verified email and permission to publish. Create a note, edit it, publish it, then delete one.                    |
| `ben`           | Unverified email and no publishing permission. Read his own notes; creating, changing and publishing are refused. |

Stop with Ctrl-C and run `deno task demo ben` to switch person. Notes, edits,
deletions and published state persist across restarts; `deno task demo --reset`
recreates only the demo database, example notes included. The notes are written
only when the demo creates its database, so a first run stopped before it
finished leaves none; `--reset` writes them again. For a custom `DATABASE_URL`,
the task appends `_demo` to its literal database name, which must be 1–58 UTF-8
bytes. It never resets the database your configuration names.

Account preferences, devices and linked-account APIs work locally. Identity
changes reset on restart. The stand-in signs in without a password or consent
screen; it sends no email and provides no hosted verification, password or
security pages. It cannot complete MFA, so notification email remains protected
even after choosing **Confirm your identity**. Connect a real tenant below to
exercise those flows.

## Run it against your tenant

You need a Udibo Identity tenant. [udibo.com](https://www.udibo.com) shows
whether sign-up is open and how to get an account. Until you have one, the demo
above runs on your machine. Once you do, in the dashboard
(`/identity/{tenantId}`):

1. **Developers → Applications → Create application**: type first-party,
   confidential, grants `authorization_code` + `refresh_token`, redirect URI
   `{your app origin}/auth/callback` (for local development, environment
   `development` and `http://localhost:8008/auth/callback`). Add
   `http://localhost:8008/` as a post-logout redirect URI, or signing out lands
   on your tenant's page instead of yours. Create a client secret and keep both
   values.
2. **Access control → Permissions**: register `notes:publish`.
3. **Access control → Roles**: create a role carrying `notes:publish`.
4. **Settings**: leave sign-up open, and turn on whichever of social sign-in,
   passwordless and two-factor you want people to meet. None of them changes
   this app.

Then start a database and create the tables. `compose.yaml` runs Postgres
locally, and `DATABASE_URL` in `.env` already points at it; to use another
Postgres, set `DATABASE_URL` instead:

```bash
docker compose up -d
```

```bash
deno task db:migrate
```

Create an untracked `.env.local` file with your tenant configuration:

```dotenv
UDIBO_ISSUER=https://<your-tenant-id>.udibo.com
UDIBO_CLIENT_ID=<application id>
UDIBO_CLIENT_SECRET=<client secret>
SESSION_SECRET=<session secret>
```

`SESSION_SECRET` is yours to generate — at least 32 bytes of real entropy, for
example:

```bash
deno eval "console.log(btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))))"
```

It encrypts the signed-in sessions this app keeps in its database, tokens
included. To rotate it without signing everyone out, set
`SESSION_SECRET=<new secret>,<old secret>`: new sessions use the first entry,
existing ones still open under the second, and after 14 days — the session
lifetime — every session sealed under the old one has expired and you can drop
it. [docs/why.md](docs/why.md#sessions-that-survive-a-restart) says why sessions
live in the database.

Keep secrets in `.env.local`; `.env` contains only local development defaults.
The development and migration tasks load both files, with `.env.local` taking
precedence. Environment variables you already exported take precedence over both
files. `.env.local` is excluded from Git and the container image.

Then start the app at `http://localhost:8008`:

```bash
deno task dev
```

`APP_ORIGIN` and `DATABASE_URL` are set in `.env` for local development.
`APP_ORIGIN` must be the origin your redirect URI is registered under;
`DATABASE_URL` is the Postgres this app keeps its own data in — each person's
notes and notification address, never anything of your tenant's. It also holds
the signed-in sessions, encrypted under `SESSION_SECRET`, so a restart keeps
people signed in and signing out ends the session on the server. All six values
are read at startup, so a missing one fails the boot rather than the first
request that needed it.

Choose **Get started**, complete sign-up, and return to **Notes**, which is
empty until you write something. Verify your email before creating, editing or
deleting a note. Open a note to edit its title and text, publish it, or delete
it; publishing needs the `notes:publish` permission. After assigning the role,
refresh the page to update the available action; no new sign-in is needed, and
the API checks the current permission on every publish request.

**Settings → Profile** shows your account details and saves your preferred
display name. **Notifications** requires fresh two-factor confirmation before
reading or changing the app's notification address. **Security** lists devices
and sign-in methods, with confirmations before signing out other devices or
disconnecting an account. Password, two-factor and connected-app links offer a
return to `/settings/security`.

Sign in from a second browser to see both devices, then sign the other one out.
The account menu's **Sign out** ends the current login.

## Telemetry

`.env` turns on Deno's built-in
[OpenTelemetry](https://docs.deno.com/runtime/fundamentals/open_telemetry/)
export (`OTEL_DENO=true`). It sends traces, metrics and logs over OTLP/HTTP to
the `OTEL_EXPORTER_OTLP_ENDPOINT` it sets, `http://localhost:4318`. This starter
bundles no collector, so nothing receives them until you run one. To see them
locally, start Grafana's all-in-one collector, then open Grafana at
<http://localhost:3000>:

```bash
docker run -p 3000:3000 -p 4317:4317 -p 4318:4318 grafana/otel-lgtm:0.8.1
```

Set `OTEL_DENO=false` in `.env.local` to turn it off. `deno task demo` always
runs with it off.

## Deploy it

Two paths, documented. Both take their configuration from the environment and
apply migrations as a release step, before the new version serves traffic.
Register the production origin's `{APP_ORIGIN}/auth/callback` redirect URI on
your tenant's application first.

`serve:prod` reads no env file, so production takes every `OTEL_*` value from
its environment, not from `.env`. The image sets `OTEL_DENO=true`: add
`-e OTEL_EXPORTER_OTLP_ENDPOINT=<your collector's OTLP/HTTP URL>` to receive the
telemetry, or `-e OTEL_DENO=false` to export none. On Deno Deploy, set the same
variables in the app's environment, or leave `OTEL_DENO` unset.

### With Docker

The `Dockerfile` builds an image that serves on port 8008:

```bash
docker build -t b2c-app .
```

Apply migrations against the production database, then start it:

```bash
docker run --rm -e DATABASE_URL=<postgres url> b2c-app deno task db:migrate
```

```bash
docker run -p 8008:8008 \
  -e APP_ENV=production \
  -e APP_ORIGIN=https://app.example.com \
  -e UDIBO_ISSUER=https://<your-tenant-id>.udibo.com \
  -e UDIBO_CLIENT_ID=<application id> \
  -e UDIBO_CLIENT_SECRET=<client secret> \
  -e SESSION_SECRET=<session secret> \
  -e DATABASE_URL=<postgres url> \
  b2c-app
```

The image runs as the unprivileged `deno` user. Its health check calls
`/healthz`, which returns `ok` without contacting your tenant or database. The
image sets production mode and runs `serve:prod`'s command, which loads no env
files; `.dockerignore` keeps both `.env` and `.env.local` out of the image.
Missing required values fail at startup, and unexpected server error details
stay out of browser responses. The build caches every dependency, and the
container starts with `--cached-only`, so it boots without network access to a
package registry. A dependency the build did not cache fails the boot and names
the module.

### With Deno Deploy

1. Create an app in your Deno Deploy organization and set the seven values above
   in its environment. `DATABASE_URL` must be a Postgres that Deno Deploy can
   reach. Set `APP_ENV=production` explicitly; use `deno task serve:prod` as the
   runtime command.
2. Build for production:

   ```bash
   deno task build:prod
   ```

3. Remove `public/build` from `.gitignore` in the environment you deploy from.
   The build output is generated, and the Deploy CLI uploads what `.gitignore`
   does not exclude, so without this the app deploys with no client bundle.
4. Apply migrations:

   ```bash
   DATABASE_URL=<postgres url> deno task db:migrate
   ```

5. Deploy:

   ```bash
   deno run -A jsr:@deno/deploy@0.0.9904 --org <your org> --app <your app> --prod
   ```

## Next

- [`docs/why.md`](docs/why.md) — why it is built this way: what a token tells
  you and what it does not, reauthentication, the stale session copy, the
  account area. Read it before you change the parts it covers; delete it
  whenever you like.
- [`FORK.md`](FORK.md) — making it yours: what to rename, what to delete, and
  what to keep.
