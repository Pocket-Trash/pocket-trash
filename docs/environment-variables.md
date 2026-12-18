# Environment Variable Placement

Variable names, meanings, validation, and defaults are defined beside the code
that consumes them:

- [Web server environment](../apps/web/src/env/server.schema.ts)
- [Web browser environment](../apps/web/src/env/client.schema.ts)
- [API Worker bindings](../apps/api/src/app.ts)
- [Scraper environment](../apps/scraper/src/env.schema.ts)
- [Discord bot environment](../apps/discord-bot/src/env.ts)
- [Discord bot operations](./discord-bot.md)
- [Database package environment](../packages/database/src/env.schema.ts)
- [Web build-time aliases](../apps/web/vite.config.ts)

This document covers only where values live and constraints that cross runtime
boundaries.

## Runtime Ownership

Pocket Trash runs the web application on Vercel, the API on Cloudflare Workers,
and the scraper and Discord bot on Railway.

| Infisical path | Owner and destination |
| --- | --- |
| `/apps/web` | Web development, builds, tests, and database commands; deploy workflows copy required values to Vercel |
| `/apps/api` | Local API development and Cloudflare Worker deployment |
| `/apps/scraper` | Local scraper commands and Railway services |
| `/apps/discord-bot` | Local Discord-bot development and its Railway service; Discord, GitHub, logger, Linear, and AI credentials stay app-owned |
| `/tools/package-manager` | Local package installation credentials |
| `/tools/logger-axiom-test` | Local live Axiom integration test |
| `/tools/github/logger-live` | Preview Axiom credentials used by Logger Live, plus the management token used by deployment map-field checks |
| `/tools/github/preview-cleanup` | Preview Bunny Storage credentials used by infrastructure cleanup |
| `tools/github/secrets` | GitHub Actions values fetched at runtime through OIDC |
| `tools/github/infisical-connection` | Bootstrap values synchronized into GitHub repository secrets |

Use the same path names in every Infisical environment that needs them. Values
remain environment-specific.

`AXIOM_MANAGEMENT_TOKEN` belongs only in `/tools/logger-axiom-test` and the
preview `/tools/github/logger-live` path. Deploy workflows fetch only that
secret from the logger tooling path to enforce the development, preview, and
production dataset map fields without placing it in an application runtime or
`tools/github/secrets`. Runtime `AXIOM_TOKEN` values remain limited to ingest,
plus query access where the logger live test requires it.

For hosted deployments, Railway owns the shared `REDIS_URL` reference for the scraper and Discord bot.
Point both services at `${{pocket-trash-queue.REDIS_URL}}`; do not copy the URL,
password, or public endpoint into Infisical. Sharing this credential also shares
capacity and outage scope, while stable app-specific queue names and payload
schemas prevent logical overlap.

Local bot/scraper `dev` commands instead default to a Redis container on localhost
port `4008`, after loading dev secrets. No new Infisical key or import is needed.
An explicit shell `REDIS_URL` overrides the dev Infisical value; either overrides
the local default and must target reachable, isolated non-production Redis.
Turbo forwards `CONTAINER_ENGINE`, `REDIS_URL`, and `SCRAPER_REDIS_PORT` for
development only. The
runner carries a shell override privately across secret injection, never in
command arguments. See [Discord local development](discord-bot.md#local-development).

The direct logger transport uses one app-bound `LOGGER_NOTIFICATION_TOKEN` in
each of `/apps/api`, `/apps/web`, and `/apps/scraper`. Store the matching values
as `LOGGER_NOTIFICATION_API_TOKEN`, `LOGGER_NOTIFICATION_WEB_TOKEN`, and
`LOGGER_NOTIFICATION_SCRAPER_TOKEN` in `/apps/discord-bot`. Never reuse a token
between apps or environments. `LOGGER_NOTIFICATION_URL` is the bot's public
`/webhooks/logger` URL and is server-only; browser logs continue through the
existing API proxy.

### Linear bot credential

Store `LINEAR_API_KEY` in `/apps/discord-bot` for both `dev` and `prod`. The key
must belong to the standard `Pocket Trash Discord Bot` member
(`linear-discord-bot@pocket-trash.app`) in the Pocket Trash workspace. Restrict
it to the Engineering team and grant the issue, comment, state, priority,
label, and attachment access required by the Feature Requests and Bug tracker
projects. Bot-created Linear activity is therefore attributed to that member.

The bot validates the actor, workspace, Engineering team, and both target
projects before starting its Discord gateway. A missing, invalid, or wrongly
owned key fails startup. Revisit OAuth before allowing the bot to connect to a
second Linear workspace.

To rotate the key, create the replacement while signed in as the dedicated bot
member, replace only `LINEAR_API_KEY` in both Infisical environments, validate
local startup, and deploy the reviewed release with explicit production
approval. Revoke the previous key from the bot member's Linear **Security &
access** settings only after the replacement is live. To revoke access without
replacement, delete the Infisical values, revoke the Linear key, and stop the
service; it will refuse to start without the credential.

## Cross-Runtime Constraints

### Erasure subject secret

`ERASURE_HMAC_SECRET` must have the same value in `/apps/api` and
`/apps/web` within one environment because both applications create
erasure-subject identifiers. Use a different value in each environment.

Generate a 256-bit value with:

```sh
openssl rand -hex 32
```

Keep it stable until every receipt created with it has expired. Vercel must
receive the matching web value during deployment because a deployed build does
not read `/apps/web` directly.

### Notification push secret

`NOTIFICATION_PUSH_SECRET` must have the same value in `/apps/api` and
`/apps/web` within one environment. The web server sends it to the API's
`/api/v0/notifications/push` route after it stores notifications, so open tabs
refetch. Use at least 32 characters, because the web server refuses a shorter
value, and a different value in each environment. Every API deployment needs it.
The web value is optional: without it, sends still work, and tabs pick up
notifications on their next load. The preview E2E job checks that the Infisical
web value opens the API preview's push route.

### Local database

Local web, API, scraper, and database commands ignore the injected
`DATABASE_URL` and use a local Postgres container. Set `URL_INITIALS` in the
repository-root `.env.local` to select a separate database:

```dotenv
URL_INITIALS=RA
```

`.env.local` takes precedence over `.env`. The runner also passes the selector to
the API, which uses it to match forwarded webhooks. See
[Local Databases](./database.md#local-databases) for setup.

For Neon URLs, use `sslmode=verify-full` and keep `channel_binding=require`. Do
not add `uselibpqcompat=true`; that opts into weaker libpq `require` semantics.

### Web build values

Browser-visible values must reach Vercel at build time. Shared server values
are copied to their `VITE_` aliases only by
[`applyWebClientEnvAliases`](../apps/web/vite.config.ts); do not expose other
server secrets to the browser bundle.

Store `BUNNY_ASSET_FOLDER_PREFIX` directly in `/apps/web`. The build copies it
to the browser-facing `VITE_ASSET_FOLDER_PREFIX` alias.

### Font Awesome package token

`FONTAWESOME_PACKAGE_TOKEN` authenticates package installation and does not
belong to an application environment schema. Store it in these locations:

| Infisical path | Environment | Consumer |
| --- | --- | --- |
| `/tools/package-manager` | `dev` | Local pnpm installs |
| `tools/github/secrets` | `preview` and `prod` | GitHub Actions and Railway installs |
| `/apps/web` | `preview` | Vercel Git-based Preview installs |

`scripts/pnpm-install.sh` writes the token to a permission-restricted temporary
user config, binds it only to `npm.fontawesome.com`, and removes the file when
installation ends. Do not prefix the token with `VITE_` or expose it to browser
code. Vercel Production does not need the token because GitHub builds the
production artifact and deploys it with `vercel deploy --prebuilt`. The Deploy
workflow copies the token from Infisical into the Railway scraper service before
Railway installs the workspace. Keep the preview template initialized with the
same value so a new native PR build can authenticate before its workflow runs.

## Operational Runbooks

- [Complete Erasure](./complete-erasure.md)
- [Database Operations](./database.md)
- [End-to-End Testing](./e2e-testing.md)
- [Development Webhook Forwarding](./clerk-webhooks.md)
- [GitHub Infisical OIDC](./github-infisical.md)
- [Logger Operations](./logger.md)
- [Railway](./railway.md)
