# Consumer app starter

A personal notes app on Deno, React and Postgres. Try it without an account,
then connect your own identity tenant and replace the example notes with your
product's data.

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
creates a separate `b2c_app_demo` database, applies its migrations, and runs
against a local stand-in Udibo Identity tenant. No account or client credentials
are needed.

| Persona         | What to try                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------- |
| `ada` (default) | Verified email and permission to publish. Create a note and publish it.                                 |
| `ben`           | Unverified email and no publishing permission. Read his own notes; creating and publishing are refused. |

Stop with Ctrl-C and run `deno task demo ben` to switch person. Notes and their
published state persist across restarts; `deno task demo --reset` recreates only
the demo database. For a custom `DATABASE_URL`, the task appends `_demo` to its
literal database name, which must be 1–58 UTF-8 bytes. It never resets the
database your configuration names.

Account preferences, devices and linked-account APIs work locally. Identity
changes reset on restart. The stand-in signs in without a password or consent
screen; it sends no email and provides no hosted verification, password or
security pages. It cannot complete MFA, so notification email remains protected
even after choosing **Confirm your identity**. Connect a real tenant below to
exercise those flows.

## What you get

Its subject is the **application half** of a consumer account — the code you
write, as opposed to what you configure. Everything a person meets while signing
in is your tenant's configuration, and this app never rebuilds it:

- **Social sign-in** (built-in Google, GitHub, Discord and Apple connectors plus
  generic OIDC) —
  [`/docs/identity/social-login`](https://www.udibo.com/docs/identity/social-login).
- **Passwordless** email codes and magic links —
  [`/docs/identity/passwordless`](https://www.udibo.com/docs/identity/passwordless).
- **Two-factor authentication and its policy** —
  [`/docs/identity/mfa`](https://www.udibo.com/docs/identity/mfa).
- **Sign-up fields and custom metadata** —
  [`/docs/identity/signup-fields`](https://www.udibo.com/docs/identity/signup-fields).

Turn any of them on in your tenant and this app changes not at all: the person
meets it on the hosted pages and comes back with a credential. What the app then
does with that credential is the part worth reading, in
[`docs/why.md`](docs/why.md#what-the-app-actually-does).

## Run it against your tenant

You need a Udibo Identity tenant. In the dashboard (`/identity/{tenantId}`):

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

Choose **Get started**, complete sign-up, and return to **Notes**. Verify your
email before creating a note. Open a note to publish it; publishing needs the
`notes:publish` permission. After assigning the role, refresh the page to update
the available action; no new sign-in is needed, and the API checks the current
permission on every publish request.

**Settings → Profile** shows your account details and saves your preferred
display name. **Notifications** requires fresh two-factor confirmation before
reading or changing the app's notification address. **Security** lists devices
and sign-in methods, with confirmations before signing out other devices or
disconnecting an account. Password, two-factor and connected-app links offer a
return to `/settings/security`.

Sign in from a second browser to see both devices, then sign the other one out.
The account menu's **Sign out** ends the current login.

## Deploy it

Two paths, documented. Both take their configuration from the environment and
apply migrations as a release step, before the new version serves traffic.
Register the production origin's `{APP_ORIGIN}/auth/callback` redirect URI on
your tenant's application first.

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
