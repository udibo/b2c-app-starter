# b2c-app

A small, cloneable **consumer app** on
[Juniper](https://github.com/udibo/juniper) (SSR React on Deno), signed in
against a **Udibo Identity tenant** through its real protocol surface. People
sign themselves up; there are no organizations, no invitations and no
administrators in it. It is a starting point, not a product: one feature, its
own Postgres, and a `data/` directory of example rows you replace with yours.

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
3. **Access control → Roles**: create a role carrying `notes:publish` — the paid
   plan.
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

And start the app:

```bash
UDIBO_ISSUER=https://<your-tenant-id>.udibo.com \
UDIBO_CLIENT_ID=<application id> \
UDIBO_CLIENT_SECRET=<client secret> \
deno task dev    # http://localhost:8008
```

`APP_ORIGIN` and `DATABASE_URL` are set in `.env` for local development.
`APP_ORIGIN` must be the origin your redirect URI is registered under;
`DATABASE_URL` is the Postgres this app keeps its own data in — each person's
notes and notification address, never anything of your tenant's. All five values
are read at startup, so a missing one fails the boot rather than the first
request that needed it.

Click **Create an account**, sign up on your tenant's hosted page, and come
back. The account page shows what the app knows about you, the preferences you
can edit, the devices you are signed in on, the accounts you can sign in with,
your notes, the write path the verification gate holds shut until you click the
link in your inbox, and a Publish button that refuses until somebody assigns you
the paid-plan role — after which it works on your very next click, with no new
sign-in. Sign in from a second browser to watch the device list grow, and sign
that one out from the first.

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
  -e APP_ORIGIN=https://app.example.com \
  -e UDIBO_ISSUER=https://<your-tenant-id>.udibo.com \
  -e UDIBO_CLIENT_ID=<application id> \
  -e UDIBO_CLIENT_SECRET=<client secret> \
  -e DATABASE_URL=<postgres url> \
  b2c-app
```

`.dockerignore` keeps `.env` out of the image, so a value you forget to set
fails the boot rather than falling back to the development default in `.env`.

### With Deno Deploy

1. Create an app in your Deno Deploy organization and set the values above in
   its environment. `DATABASE_URL` must be a Postgres that Deno Deploy can
   reach.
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
