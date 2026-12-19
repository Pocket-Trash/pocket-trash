# pocket-trash.app

Monorepo for the pocket-trash.app apps and shared packages.

## Setup

### Prerequisites

- Node.js 24.21.0 or newer within Node 24 to start pnpm
- Corepack, enabled with `corepack enable`
- pnpm 12.25.1, provided by the repo `packageManager` setting

pnpm runs every install and script on Node 24.21.0, whatever Node version is
active. `devEngines.runtime` in `package.json` pins it, and pnpm downloads it
into `node_modules/.bin` with integrity hashes from `pnpm-lock.yaml`. Run Node
through `pnpm exec node` to get the pinned version. To change it, update
`devEngines.runtime`, `engines.node`, and the `setup-dependencies` action
together; `pnpm test:workflows` fails if they drift apart.
- Infisical CLI access to the `Pocket Trash` project (`pocket-trash` slug)

### Install and configure Infisical

This repo uses the Infisical project `Pocket Trash` (`pocket-trash` slug) for
local development secrets. Production and preview host secrets are synced from
Infisical into the hosting platform where possible.

1. Install the official Infisical CLI for your OS:
   <https://infisical.com/docs/cli/overview>
2. Authenticate with `infisical login`.
3. Verify local access:

   ```sh
   infisical run --env=dev --path=/local/smoke -- node -e "console.log(process.env.TEST)"
   ```

   The command should print `Infisical working`.
4. Confirm the app secret folders you need exist:
   - `/apps/web` in `dev`, `preview`, and `prod`
   - `/apps/scraper` in `dev`
   - `/tools/package-manager` in `dev`
   - `/tools/logger-axiom-test` in `dev`, when running the live Axiom logger test

See [Environment Variables](docs/environment-variables.md) for secret paths,
runtime ownership, and links to the authoritative source schemas.

### Install the repository

Configure the Font Awesome token helper once per machine after logging in to
Infisical. It retrieves the package token automatically so `pnpm install` and
`pnpm i` work across worktrees.

```sh
corepack enable
pnpm config set --global //npm.fontawesome.com/:tokenHelper \
  "$(command -v infisical) secrets get FONTAWESOME_PACKAGE_TOKEN --env=dev --path=/tools/package-manager --projectId=1d68bea3-0525-453f-b380-3cdc82cad1f8 --plain --silent"
pnpm install
pnpm infisical:check
```

The Font Awesome token authenticates dependency installation only. Running the
installed applications does not require it.

The web app renders icons with `@fortawesome/react-fontawesome`. Non-brand
icons use `@fortawesome/pro-light-svg-icons` by default and
`@fortawesome/pro-solid-svg-icons` only when the light icon is unclear at its
rendered size. Brand icons use `@fortawesome/free-brands-svg-icons`. Regular,
Thin, Duotone, Sharp, Kit, and aggregate Pro packages are intentionally not
installed. Import icon definitions directly instead of registering a global
library.

Agent skills come from the `pt` plugin in the Pocket Trash skills repository.
Install it once per machine in Claude Code and Codex; this repository commits
no skill copies.

| Command | What it does |
| --- | --- |
| `pnpm infisical:check` | Verifies local Infisical CLI authentication. |

### Test localizations with yalc

Install yalc once with `pnpm add -g yalc`, then build and publish the sibling
`localizations` repo:

```sh
cd ../localizations
pnpm install
pnpm build
yalc publish
```

Link it into Pocket Trash:

```sh
cd ../pocket-trash
yalc add @pocket-trash/localizations --link
infisical run --env=dev --path=/tools/package-manager -- sh -c 'env "pnpm_config_//npm.fontawesome.com/:_authToken=$FONTAWESOME_PACKAGE_TOKEN" pnpm install'
```

After localization changes, run `pnpm build && yalc push` from the
`localizations` repo. See
[Localizations Local Dev With yalc](docs/localizations-yalc-local-dev.md) for
details.

## Development

Local development commands load development secrets from Infisical.

| Command | What it does |
| --- | --- |
| `pnpm dev` | Starts the web app, API, and logger watcher. |
| `pnpm dev:all` | Starts every app, including the scraper, plus the logger watcher. |
| `pnpm dev:verbose` | Starts the web app, API, and logger watcher with Infisical provider information. |
| `pnpm dev:webhooks` | Reconciles Clerk users, starts `pnpm dev`, opens Clerk and Cloudflare relays, and registers the temporary webhook targets. |
| `pnpm storybook` | Starts the web Storybook server without opening a browser. |

Set `INFISICAL_RUNNER_VERBOSE=1` when running `pnpm dev:all` if provider details
are needed. Webhook setup and relay requirements are documented in
[Development Webhook Forwarding](docs/clerk-webhooks.md).

Install [Docker or Podman](docs/docker.md). Local commands start Postgres in a
container. Before the first `pnpm dev`, create and fill the database:

```sh
pnpm db:migrate && pnpm db:seed && pnpm users:reconcile
```

Run `pnpm db:migrate` again after you pull new migrations. See
[Local Databases](docs/database.md#local-databases) for separate databases per branch.

Bot and scraper development commands
start or reuse `pocket-trash-scraper-redis` on localhost port `4008`, wait for an
Redis PING, and leave the container/data running after Ctrl+C.
No hosted Redis service or Infisical Redis secret is required. See
[local Redis setup](docs/discord-bot.md#local-development) for overrides and isolation.

## Build and validation

| Command | What it does |
| --- | --- |
| `pnpm build` | Builds all apps and packages through Turborepo. |
| `pnpm build:ci` | Builds all apps and packages with CI-provided environment variables. |
| `pnpm format` | Formats files and organizes imports with Biome. |
| `pnpm icons:check` | Checks web imports and installed Kit exports against the reviewed icon inventory. |
| `pnpm lint` | Runs repository ESLint and the complete JSDoc check. |
| `pnpm lint:jsdoc` | Checks JSDoc on eligible tracked JavaScript and TypeScript declarations. |
| `pnpm lint:openapi` | Checks every API endpoint against the live OpenAPI document, and every web server function against the API coverage list. |
| `pnpm typecheck` | Typechecks all apps and packages through Turborepo. |

## Tests

Local `pnpm test` requires `infisical login`. Use `pnpm test:ci` for the CI-style
suite without the Infisical authentication check.

| Command | What it does |
| --- | --- |
| `pnpm test` | Runs repository checks and all app and package tests with local secrets where required. |
| `pnpm test:ci` | Runs repository checks and CI test tasks without local Infisical authentication. |
| `pnpm test:icons` | Tests the icon inventory validator through its public CLI. |
| `pnpm test:jsdoc` | Tests the repository JSDoc checker. |
| `pnpm test:logger:axiom` | Runs the live Axiom logger integration test. |
| `pnpm test:watch` | Starts supported tests in watch mode with development secrets. |
| `pnpm test:watch:no-infisical` | Starts supported tests in watch mode without Infisical. |
| `pnpm test:workflows` | Tests repository workflow and command contracts. |

## Deployment and database

| Command | What it does |
| --- | --- |
| `pnpm changeset` | Creates release metadata for a change. |
| `pnpm db:drop <database>` | Deletes one local development database. |
| `pnpm db:generate` | Generates a database migration from schema changes. |
| `pnpm db:migrate` | Creates the selected local database if needed and applies migrations. |
| `pnpm db:resolve-conflicts` | Resolves Drizzle migration history conflicts. |
| `pnpm db:seed` | Seeds the selected database. |
| `pnpm db:validate:chain` | Applies the repository migration chain to disposable PGlite. |
| `pnpm db:validate:personal` | Read-only comparison of the selected local migration history. |
| `pnpm db:studio` | Opens Drizzle Studio for the selected local database. |
| `pnpm deploy` | Deploys the production realtime Worker, then the API Worker. |
| `pnpm deploy:development` | Deploys the development realtime Worker, then the API Worker. |
| `pnpm deploy:preview` | Deploys the preview realtime Worker, then the API Worker. |
| `pnpm release` | Applies pending Changesets and runs the repository release workflow. |

## Scraper

Root scraper commands start or reuse a local Redis container and inject the
scraper secrets from Infisical.

| Command | What it does |
| --- | --- |
| `pnpm dev:scraper` | Starts the scraper in watch mode. |
| `pnpm scraper:cron` | Runs one local scraper cron cycle and exits. |
| `pnpm scraper:process:dead-letter` | Processes the scraper dead-letter queue. |
| `pnpm scraper:process:queue` | Processes the scraper work queue. |
| `pnpm scraper:backfill -- matthew-martin` | Resumes historical fountain-pen discovery separately from daily scraping. |
| `pnpm scraper:scrape -- <source>` | Scrapes one source, such as `autmog`, `grimsmo-saga`, or `matthew-martin`. |
| `pnpm start` | Starts the built scraper cron service. |

See [Railway](docs/railway.md) for deployment behavior and all supported source
keys.

## Operations

| Command | What it does |
| --- | --- |
| `pnpm bunny:audit` | Audits configured Bunny services, billing, and usage. |
| `pnpm diagram:infra` | Regenerates the infrastructure diagram and metadata. |
| `pnpm diagram:database` | Regenerates the interactive diagram from the checked-out Drizzle schema. |
| `pnpm logger:axiom:map-fields` | Configures the Axiom field mapping used by the logger. |
| `pnpm resources:reconcile-storage` | Reconciles database resource records with object storage. |
| `pnpm users:reconcile` | Reconciles Clerk users into the application database. |
| `pnpm users:revoke-banned-keys` | Revokes the Clerk API keys of every banned production user (one-time backfill). |

## AI commands

Skills come from the `pt` plugin.

| Task | Claude | Codex | What it does |
| --- | --- | --- | --- |
| List workflows | `/pt:help` | `$pt:help` | Lists Pocket Trash workflows. |
| Commit | `/pt:commit` | `$pt:commit` | Writes conventional commits for this monorepo. |
| Create PR | `/pt:pr-create` | `$pt:pr-create` | Creates a GitHub PR from the current branch and commits. |
| Grill me | `/pt:grill-me` | `$pt:grill-me` | Stress-tests a plan or design with focused questions. |
| Update PR | `/pt:pr-update` | `$pt:pr-update` | Refreshes an existing PR title and description. |
| Review PR | `/pt:pr-review` | `$pt:pr-review` | Runs repository checks and reviews a PR diff for defects. |
