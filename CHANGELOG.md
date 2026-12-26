# pocket-trash.app









































## 0.17.0

### Minor Changes

* Add maker websites and social links, edited in the admin maker form and listed on maker pages. (@package/database, @package/services, @app/api, @app/web)
* Makers can have a location. Admins enter an address on the maker form, the app looks it up in OpenStreetMap and pins it, and the maker page and the public API show it with coordinates rounded to about 1 km. The seed gives real makers their published city and renames Magnus Fidgets to Magnus. (@package/database, @package/services, @package/logger, @app/web, @app/api)
* Add maker logos for the light and dark themes. (@package/database, @package/services, @app/api, @app/web)
* Filter and search the maker map, and share its view by link. (@app/web, @app/api, @package/services)
* Add the maker map page behind the maker-map flag. (@app/web, @app/api, @package/services)
* Add maker phone numbers, shown in international format on maker pages. (@package/database, @package/services, @app/api, @app/web)

### Patch Changes

* Load the account and API keys pages in full after a language change so Clerk's panels switch language too. (@app/web)
* Seed the 67 makers from the machinedpens.github.io map, 60 of them with their published city. (@package/database)
* Seed the approved phones, links and light and dark logos for the seed makers. (@package/database)
* Update the HTML parser to fix a denial-of-service advisory. (@package/markdown, @app/api, @app/scraper, @app/web)

## 0.16.1

### Patch Changes

* Fix User API errors on product, maker and material details. (@app/api, @package/services)
* Let the Claude PR reviewer review Dependabot PRs and their Changeset marker commits. (@app/api, @app/discord-bot, @app/scraper, @app/web)
* Check formatting in CI and keep commit-message validation without re-staging files on commit. (@app/api, @app/discord-bot, @app/scraper, @app/web)

## 0.16.0

### Minor Changes

* Accept Clerk user API keys on the user API, so agents and scripts can call it without a browser session. (@app/api, @package/logger)
* Let admins send notifications to chosen users or everyone from the admin area. (@app/web, @package/services, @package/logger, @app/api)
* Let AI agents read the home, help, privacy, terms, changelog and contact pages as Markdown. (@app/web)
* Let agents read the trends pages as Markdown. (@app/web)
* Notify owners when staff approve, reject, or return their product or collection item to review. (@package/services, @app/web)
* Add API endpoints for reading, submitting, and voting on feedback. (@app/api, @app/web, @package/services)
* Notify submitters when staff approve, deny, or merge their feedback, or when Linear completes it. (@package/services, @app/web, @app/api, @package/logger)
* Add a notifications bell and page for signed-in users. (@app/web, @package/services, @package/database, @package/logger, @app/discord-bot, @app/api)
* Update jsdom to 31 for web unit tests. (@app/web)
* Deliver notifications live: open tabs refetch the count, toast, and notifications page as soon as a staff send stores them. (@app/realtime, @app/api, @app/web, @package/logger)
* Add API endpoints for reading your notifications, counting unread ones, and marking them read. (@app/api, @app/web, @package/services)
* Show a toast once for new notifications. (@app/web, @package/services, @package/logger, @app/api)
* Add endpoints for adding and editing catalog products to the user API. (@app/api, @app/web, @package/services)
* Add endpoints for browsing public collectors, makers, materials, and search to the user API. (@app/api, @package/services)
* Add fountain-pen and nib catalog model editors and details. (@app/web)
* Add daily Matthew Martin fountain-pen discovery and resumable historical backfill. (@app/scraper, @package/logger, @package/infisical-runner)
* Add fountain-pen and nib catalog models, owned nib assemblies, and shared API contracts. (@package/database, @package/services, @app/api, @app/web)
* Add the realtime Worker with its notification hub Durable Object, and a `/api/v0/health/realtime` check that reaches it through the API's service binding. (@app/realtime, @app/api)
* Add resource endpoints, including multipart uploads, to the user API. (@app/api, @app/web, @package/logger, @package/services)
* Add API endpoints for reading and changing your settings. (@app/api, @app/web, @package/services)
* Add trends endpoints to the user API. (@app/api, @app/web, @package/services)
* Add an API keys page to the user pages, and update localizations to 0.64.0. (@app/web, @app/discord-bot, @package/services)
* Add product search to the API, including your own pending and private products. (@app/api, @package/services)
* Limit upload starts and deletions per user, return 500 instead of 401 when auth infrastructure fails, and keep query values out of error logs. (@app/api, @package/logger, @package/services)
* Add API endpoints for reading your collections, items, catalog options, and products. (@app/api, @package/services)
* Add API endpoints for creating, editing, and deleting your collections and items. (@app/api, @app/web, @package/services)
* Add the "Using the API" help page to the web app and Discord bot, and update localizations to 0.62.0. (@app/web, @app/discord-bot, @package/services)
* Add fountain-pen and nib collection editors with independent inline nib creation. (@app/web)

### Patch Changes

* Move the remaining GitHub Actions from the Node 20 runtime to their Node 24 releases. (@app/web)
* Refresh React, Clerk, and TanStack application dependencies. Renew the scoped Vercel tooling security exception. (@app/api, @app/web)
* Revoke a user's Clerk API keys when staff ban them, with a one-time command for users who are already banned. (@app/web, @app/api, @package/services)
* Updated Vite to 8.3.7 (@app/web)
* Refresh compatible build, lint and browser tooling while preserving validation coverage. (@app/web, @package/lint)
* Sign image links so they keep working when Bunny enforces tokens. Search results now return signed image links, and preview seeding checks shared images through Bunny Storage. (@app/web, @app/api, @package/services, @package/storage, @package/database)
* Write dependency security overrides as minimum patched versions so lockfile refreshes can update them within each major. (@app/api, @app/discord-bot, @app/scraper, @app/web)
* Show Clerk's API keys panel in Spanish, and update localizations to 0.65.0. (@app/web, @app/discord-bot, @package/services)
* Refresh compatible dependencies. (@app/api, @app/discord-bot, @app/realtime, @app/scraper, @app/web)
* Accept the `deps` and `deps-dev` commit scopes that Dependabot uses in pull request titles. (@app/api, @app/discord-bot, @app/scraper, @app/web)
* Start the Dependabot pilot with a two-PR limit and four candidate packages. (@app/api, @app/discord-bot, @app/scraper, @app/web)
* Prepare paused dependency updates with trusted Changeset automation. (@app/api, @app/discord-bot, @app/scraper, @app/web)
* Read the Dependabot Changeset writer App key from a main-only environment. (@app/api, @app/discord-bot, @app/scraper, @app/web)
* Write Dependabot Changeset markers with a GitHub App token so CI runs without manual approval. (@app/api, @app/discord-bot, @app/scraper, @app/web)
* Refresh compatible deployment tools and database utilities with the qualified Railway install patch. (@app/api, @app/scraper, @app/web, @package/database, @package/services)
* Link the agent skills that drizzle-kit ships into `.claude/skills` and `.agents/skills` during install. (@package/database)
* Refresh compatible editor, UI, local-state and Markdown dependencies. (@app/web, @package/markdown)
* Revoke every Clerk API key a user owns before account erasure deletes the Clerk user, and retry the step when a revoke fails. (@app/api)
* Fix canceled build-tool glob walks continuing filesystem reads. (@app/web)
* Add a read-only query that finds collection items pointing at a product their owner cannot see. (@package/database, @package/services)
* Refresh Hono, the Node server adapter, the Scalar API reference, Undici, and Zod to their latest release-age-eligible patch and minor versions. (@app/api, @app/discord-bot, @app/scraper, @app/web, @package/database, @package/logger, @package/queue, @package/services)
* Keep an item's saved finish when an edit leaves it unchanged. (@app/web, @package/services)
* Limit workers, cap memory, and run one suite at a time so local test runs no longer exhaust memory. (@app/api, @app/discord-bot, @app/scraper, @app/web, @package/database, @package/feature-flags, @package/infisical-runner, @package/lint, @package/logger, @package/markdown, @package/queue, @package/services, @package/storage)
* Remove deleted personal Neon branches from the erasure and database docs. (@package/database)
* Use a Postgres container instead of Neon for local development databases. (@app/api, @app/scraper, @app/web, @package/database, @package/infisical-runner)
* Use `@pocket-trash/localizations` 0.59.3, the first release that supports Node 24, so the workspace installs one version. (@app/web, @app/discord-bot, @package/services)
* Connect the Neon driver to any Postgres on 127.0.0.1. (@package/database, @app/web)
* Fix vulnerable glob preprocessing in build and lint tooling. (@app/web, @package/lint)
* Document security audits and focused validation commands. (@app/web)
* Run pnpm installs, scripts, and builds on the pinned Node 24.21.0 runtime. (@app/api, @app/discord-bot, @app/scraper, @app/web)
* Run pnpm installs, scripts, and builds with pnpm 12.25.1. (@app/api, @app/discord-bot, @app/scraper, @app/web)
* Point the migration conflict prompt at the `pt` plugin skill, and remove the committed agent skill copies and the `skills` CLI. (@package/database)
* Run local Redis and the storage test database on Podman as well as Docker. (@app/scraper, @app/discord-bot, @package/services)
* Batch preview configuration and recover from provider rate limits and transient status-read failures. (@app/scraper, @app/web)
* Stop users from adding other users' private products to collections, and keep Clerk IDs out of collection item images. (@package/services)
* Mitigate repeated wildcard matching in build dependencies. (@app/api, @app/scraper, @app/discord-bot, @app/web)
* Upgrade Redis clients while preserving connection and retry behavior. (@package/queue, @app/scraper, @app/discord-bot)
* Remove dependency overrides that no longer match any package, and let storage resolve image-size from its own range. (@package/storage)
* Let Tailwind, Vite and TanStack Start use the lightningcss versions they request instead of an old pinned release. (@app/web)
* Update the Vercel CLI to 68.0.0, which removes Zod 3, and drop the expired Zod audit exception. Override vulnerable tar, ws, and minimatch releases so the security audit passes without exceptions. (@app/api, @app/discord-bot, @app/scraper, @app/web)
* Renew expired image links while people browse. When a photo fails because its link expired, the app reloads the page data once to get fresh links. Lists and galleries keep their page, and add and edit pages never reload. (@app/web)
* Stop resource storage cleanup from deleting production and development files. (@package/database)
* Show a dedicated error for an over-long admin notification message, and update localizations to 0.61.0. (@app/web, @app/discord-bot, @package/services)
* Read PR review credentials from a separate Infisical project that CI cannot access. (@app/web)
* Share collection input rules between the web app and the API. (@app/web, @app/api, @package/services)
* Retain the build cache for fresh Vercel previews. (@app/web)
* Scope CI dependency installs and reuse isolated pnpm caches. (@app/api, @app/scraper, @app/discord-bot, @app/web)
* Bundle the reviewed Font Awesome Kit and check its icon inventory. (@app/web)
* Link the agent skills that `@tanstack/highlight` ships into `.claude/skills` and `.agents/skills` during install. (@app/web)
* Link the agent skills that TanStack Router, Start, and Table ship into `.claude/skills` and `.agents/skills` during install. (@app/web)
* Hide internal routes from the API reference and redirect `/api/docs` to the current version's reference. (@app/api)
* Exclude web icon downloads from Railway backend installs. (@app/scraper, @app/discord-bot)
* Allow immediate updates to the user-managed Font Awesome Kit. (@app/web)
* Add opt-in Claude code reviews for pull requests, off until `PR_REVIEW_ENABLED` is set. (@app/web)
* Compile with TypeScript 7 while preserving compiler API compatibility for lint tooling. (@app/api, @app/discord-bot, @app/scraper, @app/web, @package/database, @package/feature-flags, @package/infisical-runner, @package/lint, @package/logger, @package/markdown, @package/queue, @package/services, @package/storage)
* Document the reviewed Font Awesome Kit inventory and update process. (@app/web)
* Run unit and Storybook browser tests on the matching Vitest 5 toolchain. (@app/api, @app/discord-bot, @app/scraper, @app/web, @package/database, @package/feature-flags, @package/infisical-runner, @package/lint, @package/logger, @package/markdown, @package/queue, @package/services, @package/storage)
* Add a lint check that fails when a web server function has no API operation, exemption, or planned API work. (@app/api)
* Remove the withdrawn Picomatch audit exception and temporary patches. (@app/api, @app/scraper, @app/discord-bot, @app/web)

## 0.15.0

### Minor Changes

* Unify material-option editing, clarify alloys and reusable materials, and use a centered desktop modal with accessible icon actions. (@app/web)
* Preselect an explicitly filtered product type when creating a product, name creation actions by type, and explain pen actuators consistently. (@app/web)
* Group collection item details and start personal descriptions with catalog text. (@app/web)
* Choose a catalog product before collection-item details, reveal useful browsing controls progressively, and safely reset product-specific selections when changing products. (@app/web)
* Explain optional product aliases beside product identity and replace live comma parsing with validated Add/Enter entry and removable badges. (@app/web)
* Connect an owned actuating part to its installed physical mechanism while keeping multi-role parts installed once. (@app/web, @package/services, @package/database)
* Allow confirmed customization exceptions when installing owned pen parts. (@app/web, @package/services, @package/database)
* Assign multiple functional roles to one pen part and share its compatibility across roles. (@app/web, @package/services)
* Associate physical actuating parts with the mechanisms they operate from either product editor. (@app/web, @package/services, @package/database)
* Record pen interchangeability and require confirmation for customized compatible parts. (@app/web, @package/services, @package/database)
* Persist collection item visibility and use consistent binary switches. (@app/web, @package/services)

### Patch Changes

* Qualify BullMQ 6 with the existing Redis client and retained queue-job behavior. (@package/queue)
* Wait for collection detail navigation before checking public item visibility. (@app/web)
* Update Changesets CLI while preserving private-package release planning. (@app/web)
* Cover UTC scheduling boundaries and invalid cron fields. (@app/scraper)
* Use cron-parser 5 while preserving UTC scraper schedule selection. (@app/scraper)
* Update JSDoc lint tooling to the qualified 65.x release. (@package/lint)
* Honor Vitest worker limits during local tests and release validation. (@app/api, @app/discord-bot, @app/scraper, @app/web, @package/database, @package/feature-flags, @package/infisical-runner, @package/lint, @package/logger, @package/markdown, @package/queue, @package/services, @package/storage)
* Remove matured Clerk, TanStack and Storybook release-age exceptions. (@app/web)
* Allow visual checks to read the complete catalog source within bounded limits. (@app/web)
* Remove the matured use-effect-reducer release-age exception. (@app/web)
* Remove an unused logging lint suppression while preserving SQL-parameter redaction. (@package/services)
* Renew the scoped Vercel tooling security exception for seven days. (@app/web)
* Remove the duplicate Miniflare Undici override. (@app/api, @app/web)

## 0.14.0

### Minor Changes

* Search private collections by their names and descriptions and owned items by product name and description. (@app/web)

### Patch Changes

* Include private package registry configuration in Railway builds. (@app/scraper, @app/discord-bot)

## 0.13.0

### Minor Changes

* Add anonymous product drilldowns to app-wide collection status Trends. (@app/web, @package/services)
* Recover Axiom fallback notifications with durable reconciliation and shared event deduplication. (@app/discord-bot, @app/api, @package/queue, @package/logger)
* Add the shareable search page and reusable pagination. (@app/web)
* Route authenticated GitHub webhooks through the Discord bot's durable notification queue and retire the GitHub Actions notifier. (@app/discord-bot, @package/infisical-runner, @package/queue)
* Add owner-only Discord ticket controls, recovery and advisory classification. (@app/discord-bot, @package/logger)
* Add independently ordered public and private Markdown notes to collection items. (@app/web, @package/services, @package/database)
* Add searchable public user profile destinations. (@app/web, @package/services)
* Add public and private collection item statuses with synchronized sale history and an owner public-preview dialog. (@app/web, @package/services, @package/database)
* Add the production Discord bot runtime, queue worker, role guards, and Railway service. (@app/discord-bot)
* Add the global compact search experience. (@app/web)
* Require image metadata for product types (@app/web, @package/database, @package/services)
* Add the selected Discord notification card renderer. (@app/discord-bot)
* Add personal collection status Trends with URL-backed item drilldowns. (@app/web, @package/services)
* Store, edit, and display optional product weights for each material combination. (@app/web, @package/database, @package/services)
* Use ranked public search results across product, collection, maker, material, and resource directories. (@app/web, @package/services)
* Add staff-only help links with English topic choices and optional member mentions. (@app/discord-bot)
* Add private-by-default profile visibility controls and mask private profile attribution across public routes and search. (@app/web, @package/database, @package/services)
* Add anonymous app-wide collection status totals and live public drilldowns. (@app/web, @package/services, @package/database)
* Record ownership-period paid and sold prices with saved currencies and owner-controlled paid-price visibility. (@app/web, @package/services, @package/database)
* Add public status Trends and item drilldowns to published profiles. (@app/web, @package/services)
* Add the synchronized public search index and ranked query service. (@package/database, @package/services)
* Add shared typed queues and migrate scraper delivery. (@package/queue, @app/scraper)
* Add stable logger event identities and an app-authenticated direct Discord notification path for selected production errors. (@app/api, @app/discord-bot, @app/scraper, @app/web, @package/logger)
* Add recoverable Discord-to-Linear ticket persistence and bounded attachment processing. (@app/discord-bot)

### Patch Changes

* Share account preferences across routes while isolating accounts and preserving browser preferences. (@app/web)
* Preserve responsive galleries, pagination, and sidebar interactions across viewport and lifecycle changes. (@app/web)
* Replace icons on user-facing catalog and resource pages with Font Awesome Pro Light. (@app/web)
* Replace icons on admin and operational pages with Font Awesome Pro Light. (@app/web)
* Enforce the Axiom event and map-field contract. (@package/logger)
* Preserve catalog administration drafts, image retries, and pending configuration changes. (@app/web)
* Preserve erasure confirmations and stop stale privacy workflows across account changes. (@app/web)
* Fetch shared workflow secrets directly from Infisical. (@package/logger, @package/storage)
* Keep resource category searches in sync with the latest input.
  Remove unused database viewer development dependencies. (@app/web)
* Complete the Markdown editor state migration. (@app/web)
* Consolidate agent coding standards under one index and remove superseded guides. (@app/web)
* Consolidate JSDoc coding guidance. (@app/web)
* Validate and preserve configured Discord routing, forum, tag, and Axiom intake IDs. (@app/discord-bot)
* Keep in-memory queue retries scheduled when their timer fires early. (@package/queue)
* Keep product editing and catalog moderation drafts safe through explicit save lifetimes. (@app/web)
* Preserve collection drafts and ordered saves through explicit editing and upload lifetimes. (@app/web)
* Run required CI checks for pull requests targeting feature branches. (@app/api, @app/scraper, @app/web, @app/discord-bot)
* Provide package authentication to Railway Discord bot builds. (@app/discord-bot)
* Replace icons in shared application chrome and reusable UI components with Font Awesome Pro Light. (@app/web)
* Validate the dedicated Linear bot credential and required ticket targets at startup. (@app/discord-bot)
* Start and verify isolated local Redis for bot and scraper development. (@app/discord-bot, @app/scraper, @package/infisical-runner)
* Document one-time Font Awesome authentication for local pnpm installs. (@app/web)
* Support ordered product links across catalog storage, editing, display, and scraper synchronization. (@app/scraper, @app/web, @package/database, @package/logger, @package/services)
* Run mutation tests with disposable Postgres instead of Neon branches. (@package/database, @package/storage, @app/web)
* Update vulnerable dependencies and remove the withdrawn braces exception.
  Limit CI test concurrency to prevent database-test resource contention. (@app/api, @app/discord-bot, @app/scraper, @app/web)
* Remove unused dependencies and obsolete workspace overrides. (@app/api, @app/web, @package/database)
* Add authenticated Font Awesome Pro support and migrate the footer brand icons. (@app/web)
* Patch Undici against malformed response denial of service. (@app/api, @app/discord-bot, @app/scraper, @app/web)
* Update Zod 4 to 4.6.6 and restrict the temporary legacy tooling exception. (@app/api, @app/discord-bot, @app/scraper, @app/web, @package/database, @package/logger, @package/queue, @package/services)
* Allow slow Redis volume mounting during preview deployment verification. (@app/scraper)
* Provide Railpack's private package token and validate the Axiom intake webhook URL. (@app/discord-bot)
* Finish the Font Awesome migration and reject new Lucide imports. (@app/web, @package/lint)
* Authenticate Railway package installation and preserve service variables. (@app/scraper)
* Cancel superseded global searches and preserve keyboard and focus behavior across modal changes. (@app/web)
* Wire opt-in PR visuals and manual credential checks, and renew the approved temporary development-tooling audit exception. (@app/api, @app/discord-bot, @app/scraper, @app/web)
* Remove obsolete Redis infrastructure declarations after the shared queue cutover. (@app/scraper, @app/discord-bot)
* Follow the promoted PR reviewer release channel. (@app/web)
* Keep public search results and filters aligned with URL history without losing in-progress edits. (@app/web)
* Make public privacy test fixtures support unsaved preferences. (@app/web)
* Route scraper deployments to persistent shared Redis and support workspace-scoped Railway credentials in CI. (@app/scraper, @app/discord-bot)
* Preserve access and feature flag drafts across retries and account changes. (@app/web)
* Preserve feedback drafts, votes, and planning requests across workflow lifetimes. (@app/web)
* Preserve Markdown editor lifecycles with explicit editing and loading transitions. (@app/web)
* Preserve chart, clipboard, recovery, and readiness behavior across UI lifetimes. (@app/web)
* Enforce web state ownership across application code, stories, tests, and browser harnesses. (@app/web, @package/lint)
* Stage the shared Railway queue with RDB and AOF persistence while retaining the legacy scraper queue for migration. (@app/scraper)
* Preserve resource drafts and pending actions across account and visibility changes. (@app/web)
* Rename the web asset-folder secret and reconcile workflow and Railway secret ownership. (@app/web)
* Select ticket-summary and advisory classification models with reproducible synthetic evaluations. (@app/discord-bot)
* Use localization release 0.43.0. (@app/web)
* Fix native Vite config loading for web tests. (@app/web)
* Update Storybook and redirect tooling to patched security releases.
  Renew the temporary braces security exception for seven days. (@app/web)

## 0.12.0

### Minor Changes

* Publish privacy-safe app-wide collection lifecycle Trends. (@app/web, @package/database, @package/services)
* Add Spinner-specific Trends with coverage-qualified characteristic distributions. (@app/web, @package/services)
* Let Pen editors select, clear, and create compatible Pen parts from the main product form. (@app/web, @package/services)
* Add Pens and Refills Trends by refill format. (@app/web, @package/services)
* Compare personal collection composition with privacy-safe community percentages. (@app/web)
* Add a privacy-safe public Collectors chart and equivalent table. (@app/web)
* Add UTC recorded-activity Trends for public catalog, privacy-safe community, and private user records. (@package/services, @app/web)
* Auto-select unambiguous collection product fields and collapse the product selector after selection. (@app/web)
* Move Pen refill compatibility into the top-level product editor and simplify compatibility to Pen-wide refill groups or individual refills. (@app/web, @package/database, @package/services, @package/logger)
* Add the public catalog-product Trends overview with stable product-type filters and accessible exact counts. (@app/web, @package/services)
* Add privacy-safe maker and product Trends drill-downs. (@app/web, @package/database, @package/services)
* Track effective ownership periods for collection items, including corrections, departures, and reacquisitions. (@package/database, @package/services, @app/web)
* Support products and collection items with material combinations. (@package/database, @package/services, @app/scraper, @app/web)
* Add configurable privacy-safe Parts and Accessories Trends. (@app/web, @package/database, @package/logger, @package/services)
* Replace generic Pen configuration with direct compatible and installed parts. (@app/scraper, @app/web, @package/database, @package/services)
* Add owner-only current-state collection Trends with stable drill-down filters. (@app/web, @package/services)
* Add opt-in, privacy-filtered public personal Trends pages. (@app/web, @package/database, @package/services)
* Add Slider-specific Trends distributions. (@app/web, @package/services)
* Add effective-date personal collection history Trends. (@app/web, @package/services)
* Publish privacy-safe collection-item Trends by product type with atomic generations, nightly refreshes, and accessible public chart states. (@app/api, @app/web, @package/database, @package/services)
* Add exact catalog and privacy-safe collection material Trends with stable drill-down filters. (@app/web, @package/database, @package/services)

### Patch Changes

* Exclude the Autmog Pen Clips accessory from Pen scraper runs. (@app/scraper)
* Update Pocket Trash skills to v0.5.5. (@package/database)
* Run the canonical Autmog and Saga scrapers once per week. (@app/scraper)

## 0.11.1

### Patch Changes

* Ignore non-product terminology aliases when loading catalog product type aliases. (@package/services)
* Exclude Autmog accessories from canonical pen scraper jobs. (@app/scraper)

## 0.11.0

### Minor Changes

* Sync capped Grimsmo Saga appearances and product images. (@app/scraper)

### Patch Changes

* Remove the retired Autmog archive application and its bundled static data. (@app/web, @package/logger)
* Render released Pens configuration translations. (@app/web)

## 0.10.1

### Patch Changes

* Create canonical Autmog finishes discovered during scraper synchronization. (@app/scraper)

## 0.10.0

### Minor Changes

* Add deterministic development and preview fixtures for Pens and refills. (@package/database)
* Add complete Pens, parts, refill, configuration, evidence, market, and compatibility administration. (@package/services, @app/web, @package/logger)
* Write recurring Autmog scraper updates directly to the canonical Pens catalog. (@app/scraper, @package/storage)
* Add owned Pen configuration, serial numbers, refill compatibility warnings, and images. (@package/services, @package/logger, @app/web)
* Add the normalized Pens, Pen parts, refill offerings, compatibility, provenance, market, evidence, and product-configuration schema. (@package/database, @package/services)
* Retarget Grimsmo Saga material discovery to the canonical Pens catalog. (@app/scraper)
* Simplify refill compatibility to direct catalog relationships without evidence or approval metadata. (@package/database, @package/services, @app/web)
* Add public Pen and refill catalog details, search, and compatibility views. (@app/web, @package/services)

### Patch Changes

* Renew the temporary braces audit exception while no patched release exists. (@package/lint)
* Remove dormant refill evidence and lifecycle schema. (@package/database, @package/services, @app/scraper)
* Run the canonical Autmog and Grimsmo Saga scrapers every 30 minutes during cutover verification. (@app/scraper)

## 0.9.0

### Minor Changes

* Add the normalized Pens, Pen parts, refill offerings, compatibility, provenance, market, evidence, and product-configuration schema. (@package/database, @package/services)

### Patch Changes

* Add configurable product-type grouping and product directory navigation. (@app/web, @package/database, @package/logger, @package/services)
* Document the verified production refill seed selection and additional Pilot, Zebra, and Uni evidence. (@package/database)
* Document the final Pens database schema contract. (@package/database)
* Document the approved normalized Autmog and Saga target mapping. (@package/database)
* Document the Saga appearance-model limitations. (@package/database)
* Document the approved Pens production cutover and cleanup gates. (@package/database)
* Reduce the development and preview KAP catalog fixtures to representative spinner and spinner-button image sets. (@package/database)
* Document reusable product-configuration availability rules. (@package/database)

## 0.8.0

### Minor Changes

* Add alloy and grade pages with scoped material discovery and public images. (@app/web, @package/services)
* Add material alloys and grades, durable product assignments, retained collection selections, and scoped image administration. (@app/web, @package/database, @package/services, @package/storage, @package/logger)
* Upgrade to Drizzle RC4 with timestamp-folder migrations and a fresh baseline requiring all existing databases to be rebuilt. (@package/database, @package/services, @app/api, @app/web, @app/scraper)

### Patch Changes

* Document the refill compatibility evidence and exception model. (@package/database)
* Document refill-offering provenance and market lifecycle representation. (@package/database)
* Rename catalog and collection subtype tables with rollout compatibility views. (@package/database, @package/services)
* Document reusable catalog terminology and product alias behavior for the Pens schema. (@package/database)
* Document the canonical Pens and refill domain baseline. (@package/database)
* Fix intermittent theme persistence E2E failures. (@app/web)
* Run development and CI on Node 24 and Ubuntu 26.04. (@app/api, @app/scraper, @app/web)
* Document Monteverde PP43 membership in the Parker G2 compatibility group. (@package/database)
* Remove the retired catalog and collection subtype compatibility views. (@package/database)
* Migrate scraper deployment settings to Railway Infrastructure as Code. (@app/scraper)
* Preserve full SSL verification for Neon database URLs (@package/infisical-runner)
* Document the authoritative Autmog source inventory and the missing preserved Saga dataset gate. (@package/database)
* Enforce complete OpenAPI coverage for API endpoints.
  Fix theme persistence test timing and cover disabled theme controls. (@app/api, @app/web)
* Stabilize Markdown table keyboard interaction tests. (@app/web)
* Document the decision to group all Floatune refills with EnerGel. (@package/database)
* Allow baseline migration tests more setup time. (@package/database)
* update skills to 0.5.4 (@package/database)

## 0.7.1

### Patch Changes

* Fix Railway uploads missing required install and build inputs. (@app/scraper)

## 0.7.0

### Minor Changes

* Model sliders with direct included inserts and remove unreleased insert offer metadata. (@package/database, @package/services, @app/web)
* Add maker terminology aliases and shared catalog search. (@package/database, @package/services, @app/web, @package/logger)
* Audit user ban decisions and retry failed post-provider audit delivery. (@app/api, @app/web, @package/database, @package/services)
* Add installed plate and insert management for owned slider assemblies. (@app/web, @package/database, @package/services)
* Add pattern, compatibility family, exact plate, and spinner-button filters across the catalog and collections. (@package/services, @app/web)
* Store catalog measurements with their original metric or imperial units and display converted values from one measurement-system preference. (@app/web, @package/database, @package/services)
* Add persistent collapsible sidebars and place user collection filters above their card grids. (@app/web)
* Add permanent deletion for owned collection items. (@app/web, @package/services, @package/logger)
* Add the public makers directory with popularity, catalog counts, and alphabetical navigation. (@app/web, @package/services)
* Add administered maker images with shared upload, archive, audit, and erasure lifecycles. (@app/web, @package/database, @package/services, @package/storage)
* Seed deterministic slider, plate, and insert fixtures in development and preview databases. (@package/database)
* Add slider, plate, and insert catalog support. (@package/database, @package/services, @app/web, @package/logger)
* Split catalog, collection, and collection-item forms into responsive columns on large screens and keep long media names inside their columns. (@app/web)
* Add public maker detail pages, URL-backed related catalog pagination, and internal maker links. (@app/web, @package/services)
* Add stable maker profiles and administration. (@app/scraper, @app/web, @package/database, @package/logger, @package/services)
* Model slider inserts as fixed layouts and add reusable magnet configuration snapshots and presets. (@package/database, @package/services, @app/web, @package/logger)
* Enforce inherited privacy for installed slider and spinner components, preserve saved preferences, and redact unavailable assembly details. (@package/services, @app/web)
* Add exact body-hosted slider magnet setups. (@package/database, @package/services, @app/web)
* Add staff collection-item approval, rejection, and reversal with required decision reasons. (@app/web, @package/database, @package/services)
* Audit product and collection-item approval decisions atomically. (@package/services)
* Add confirmed collection and item deletion with complete transactional audit history. (@package/services, @app/web)
* Show Clerk profile pictures on public collections and owner attributions. (@app/web, @app/api, @package/services, @package/database)
* Add public material directory and detail pages. (@package/services, @app/web)
* Add durable catalog manifest import safety, application history, and ownership tracking. (@package/database, @package/services)
* Make catalog appearances optional and add reusable patterns. (@package/database, @package/services, @package/logger, @app/web)
* Standardize responsive content widths and add shared user sidebars. (@app/web)
* Add durable owned insert setups and host-safe slider setup resolution. (@app/web, @package/database, @package/services)
* Add collection summaries and expand Markdown descriptions to 5,000 characters. (@package/database, @package/services, @app/web)
* Add material content, images, and product-administrator management. (@app/web, @package/database, @package/services, @package/storage, @package/logger)
* Add standalone owned sliders, plate sets, and insert sets with complete collection lifecycle support and live body-hosted setup details. (@package/database, @package/services, @app/web, @package/logger)
* Add the product approval workflow. (@app/web, @package/database, @package/services)
* Add exact insert-hosted slider configurations and advertised defaults (@package/database, @package/services, @app/web, @package/logger)
* Sort catalog products by meaningful recent updates. (@package/services, @package/database)
* Paginate product and collection cards responsively and optimize their images. (@app/web)
* Add confirmed product deletion with transactional audit and image cleanup, and preserve destructive button hover contrast. (@package/services, @app/web, @package/logger)

### Patch Changes

* Document web platform infrastructure contracts. (@app/web)
* Document collection and gallery component contracts. (@app/web)
* Document account, authorization, feature-flag, feedback, and user-settings contracts. (@app/web)
* Document catalog and product component contracts. (@app/web)
* Update source-map-js to the patched 1.2.2 release. (@app/api, @app/scraper, @app/web)
* Document resource service contracts. (@package/services)
* Document shared web component contracts. (@app/web)
* Make change classification explicit and report unknown paths. (@app/web)
* Block vulnerable and newly published packages before builds and deployments. (@package/services, @package/storage, @package/lint, @app/scraper, @app/api, @app/web)
* Document service audit contracts. (@package/services)
* Reuse immutable preview seed images without sharing deletion ownership. (@package/database, @package/services)
* Document web UI primitive contracts. (@app/web)
* Document resource component contracts. (@app/web)
* Repair databases that applied the slider migration stack before its merge-time rebase. (@package/database)
* Document resource and upload library contracts. (@app/web)
* Document web infrastructure library contracts. (@app/web)
* Restore production web deployments by running the repository lint command. (@app/web)
* Dispatch hourly scraper producers by UTC calendar slot and process the queue every five minutes. (@app/scraper, @package/logger)
* Restore builds blocked by the unpatched braces advisory. (@app/api, @app/scraper, @app/web)
* Document where agents store research and engineering decisions. (@app/web)
* Complete audit, Linear, and upload contract documentation. (@app/web)
* Cover public collection browsing and effective privacy with browser tests. (@app/web)
* Add CJK input composition coverage for the Markdown editor rollout. (@app/web)
* Remove the vulnerable Solana/Jayson dependency chain from the Clerk UI bundle. (@app/web)
* Gate preview E2E by changed files and support full isolated override runs. (@app/web)
* Replace redundant service, storage, and erasure docs with source-adjacent JSDoc and a focused Bunny operations runbook. (@package/services, @package/storage, @app/scraper, @app/api, @app/web)
* Recreate stale preview databases before deployment. (@package/database)
* Add expandable product selection with search and paginated image cards. (@app/web)
* Document web resource page contracts. (@app/web)
* Add secure Markdown link, table, and clipboard interactions. (@package/markdown, @app/web)
* Model slider clicks from physical magnet layouts. (@package/database, @package/services, @app/web)
* Keep long product names inside collection product selection buttons. (@app/web)
* Document catalog service contracts. (@package/services)
* Add the Markdown editor to catalog forms. (@app/web)
* Add conditional agent validation guidance and a root command for safe preview E2E tests. (@app/web)
* Validate repository migration chains in disposable PGlite and compare personal Neon history without writes. (@package/infisical-runner, @package/database)
* Reduce Railway documentation to deployment operations and keep scraper runtime contracts beside source. (@app/scraper)
* Promote included slider plates to an exact top-level product relationship. (@package/database, @package/services, @app/web)
* Enforce complete JSDoc across tracked source. (@package/lint, @app/web, @package/database)
* Add an interactive diagram generated from the checked-out Drizzle schema. (@package/database)
* Simplify and document the root developer command surface. (@package/logger, @package/infisical-runner, @app/scraper, @app/api, @app/web)
* Repair feedback lifecycle columns skipped by older migration histories. (@package/database)
* Launch the public localized product changelog. (@app/web)
* Document web catalog and archive page contracts. (@app/web)
* Keep design policy beside web source and stabilize deletion confirmation tests. (@app/web)
* Treat recorded slider weight as the complete assembled product. (@package/database, @package/services, @app/web)
* Add the Markdown editor to collection forms. (@app/web)
* Narrow manifest and tooling preview isolation and label required preview databases. (@app/api, @app/scraper, @app/web)
* Fix loading headings and switching Markdown back to the visual editor. (@app/web)
* Document API application contracts. (@app/api)
* Restrict isolated Neon preview branches to database-changing pull requests. (@app/web)
* Replace generated schema docs with focused inline JSDoc. (@package/database)
* Regenerate the web route tree with the pinned TanStack router. (@app/web)
* Add end-to-end coverage for collection selection, duplicate warnings, and linked-item moves. (@app/web)
* Trim database documentation to durable operations. (@package/database)
* Document catalog and pen library contracts. (@app/web)
* Make generated and read-only form fields visibly non-editable. (@app/web)
* Document web route contracts. (@app/web)
* Document web admin page contracts. (@app/web)
* Cover collection lifecycle and deletion choices with isolated browser tests, stabilize protected preview runs, remove empty preview storage folders, pin the patched TanStack Start release, and keep Storybook compatible with its router API. (@app/web, @app/api, @package/storage)
* Run metadata-only validation for PR edits and block unclassified paths. (@app/web)
* Let audit-log action and target columns fill the available table width. (@app/web)
* Patch command parsing and image processing dependencies with security fixes. (@app/api, @app/web, @package/storage)
* Publish the highlighted Markdown help guide. (@app/web)
* Keep the shared site header visible on route error pages. (@app/web)
* Move environment contracts to source documentation. (@app/api, @app/web)
* Reduce logger documentation to an operational runbook. (@package/logger)
* Add committed pull-request validation orchestration. (@app/web)
* Retry transient Bunny failures during idempotent catalog image seeding. (@package/database)
* Document web account and general page contracts. (@app/web)
* Target mutation E2E coverage to changed product areas. (@app/web)
* Reuse exact-byte image uploads and cover collection image history, privacy, failure recovery, and deletion with browser tests. (@app/web)
* Run non-mutating browser regressions against the current worktree. (@app/web)
* Remove slider compatibility families and allow any available matching component. (@package/database, @package/services, @package/logger, @app/web)
* Document storage workflow contracts. (@package/services)
* Fix public collection test fixture typing. (@app/web)
* Reduce collection cover E2E upload fixture sizes. (@app/web)
* Skip irrelevant pull request validation with conservative change-aware CI and Storybook gates. (@app/web)
* Seed KAP EDC products and complete image galleries in non-production databases. (@package/database)
* Document account and feedback service contracts. (@package/services)
* Link blocked database preview comments to the exact Deploy run and branch-filtered history. (@app/web)
* Restore the missing historical migration snapshot. (@package/database)
* Keep hidden upload inputs from inheriting visible input dimensions. (@app/web)
* Remove obsolete plugin-specific lint configuration. (@package/lint)

## 0.6.0

### Minor Changes

* Record transactional audit events for collection, item, cover, and image mutations, including required reasons for staff actions on another owner's collection. (@app/api, @app/web, @package/services)
* Record transactional audit events for product, product-image, catalog lookup, and maker URL-validity mutations, including required reasons for cross-owner staff actions. (@app/web, @package/services)
* Delete Clerk accounts last, resume erasure from deletion webhooks, and report provider orphans without exposing user identifiers. (@app/api, @app/web, @package/logger, @package/services)
* Add collection image galleries, batch uploads, cover management, and automatic cover replacement. (@app/web, @package/services)
* Add authenticated feedback submission, personal request tracking, and admin moderation. (@app/web, @package/database, @package/logger, @package/services)
* Connect admin Linear accounts and plan approved feedback as retry-safe issues or projects. (@app/web, @package/logger, @package/services)
* Add the durable complete-erasure request service and account guard. (@app/api, @app/web, @package/database, @package/logger, @package/services)
* Add grouped admin navigation, notification hubs, and feedback administration. (@app/web, @package/logger, @package/services)
* Add the permission-gated, filtered, keyset-paginated admin audit log. (@app/web, @package/services)
* Add atomic collection archive, move-and-delete, and permanent deletion choices with authorization and storage cleanup. (@app/web, @package/logger, @package/services)
* Add permission-gated user ban management with resumable Clerk reconciliation. (@app/web, @package/database, @package/services)
* Add verified self-service and admin account-erasure actions and status pages. (@app/web, @package/database, @package/services)
* Erase account-owned upload objects from Bunny Storage and its CDN with durable exact-key retries. (@app/api, @package/database, @package/services, @package/storage)
* Add product source details and collection item description and bearing overrides. (@app/web, @package/database, @package/logger, @package/services)
* Publish the English Terms of Service at the public route. (@app/web)
* Add bounded audit-log exports. (@package/database, @package/services, @app/web)
* Add global route error recovery with safe diagnostics. (@app/web, @package/logger)
* Publish the English Privacy Policy at the public privacy route. (@app/web)
* Add protected deletion for completed audit-log exports. (@package/database, @package/services, @app/web)
* Add feedback request, active, and archive administration. (@app/web, @package/database, @package/logger, @package/services)
* Erase account-linked database records while preserving shared data without attribution. (@package/database, @package/services)
* Add the reusable visual and Source Markdown editor and shared code-block downgrade helper. (@app/web, @package/markdown)
* Support AVIF image uploads across catalog and resource workflows. (@app/api, @app/scraper, @app/web, @package/services, @package/storage)
* Add code-owned staff roles and exact capability checks across API, web, and service authorization. (@app/api, @app/web, @package/services)
* Add the append-only audit event schema, shared audit writer, and account-erasure redaction support. (@package/database, @package/logger, @package/services)
* Synchronize feedback lifecycle states with Linear. (@app/api, @app/web, @package/database, @package/logger, @package/services)
* Unify uploads and safe cleanup through shared storage sessions, preserve originals up to 25 MiB, and optimize image delivery with Bunny Dynamic Images.
  Require an explicit valid scraper image folder prefix at startup and remove the production namespace fallback.
  Log storage mutations and cleanup retries, queue physical deletion after database commit, and consolidate storage configuration and app import boundaries.
  Use localizations v0.9.0 for upload size labels and shared upload errors, and correct resource image help to 25 MiB.
  Include storage target and file types, file and cleanup counts, and hashed file identifiers in operation logs. (@app/api, @app/web, @app/scraper, @package/database, @package/services, @package/storage, @package/logger, @package/eslint)
* Forward Linear webhooks to preview and local environments. (@app/api)
* Add feedback discovery, voting, duplicate suggestions, and complete request history. (@app/web, @package/logger, @package/services)

### Patch Changes

* Audit feedback and feature-flag administration. (@app/web, @package/services)
* Add a localized site-wide footer and public contact, privacy, and terms placeholders. (@app/web)
* Download complete resource versions and count downloads per version. (@app/web, @package/database, @package/storage, @package/services)
* Centralize Biome formatting and ESLint rules in the shared lint package. (@app/web)
* Remove legacy Pocket Trash skill version checks and install the current skills on demand. (@app/web)
* Document database tooling, seed data, runtime contracts, and migration-test fixtures. (@package/database)
* Prevent collection buttons from being installed on multiple spinners. (@package/database, @package/services)
* Deploy and validate the secrets required for complete account erasure. (@app/api)
* Run database migrations through direct Neon connections while keeping deployed application traffic pooled. (@package/database)
* Load the approved v1.1 Privacy Policy and Terms of Service (@app/web)
* Cover spinner-only form fields and fix API preview deployments. (@app/api, @app/web)
* Enforce complete JSDoc on changed declarations. (@package/eslint)
* Audit resource mutations with staff reasons and erasure-safe state snapshots. (@package/services, @app/web)
* Document scraper database and queue contracts. (@app/scraper)
* Document Autmog and Grimsmo source integration contracts. (@app/scraper)
* Classify new resource categories without PostgreSQL system columns. (@package/services)
* Block account-linked writes after complete erasure begins and verify every retryable workflow step converges. (@package/database, @package/services)
* Ignore the local `.linear.toml` linear-cli config. (pocket-trash.app)
* Keep Neon preview databases isolated from production user data and avoid printing masked secrets outside GitHub Actions. (@app/api)
* Add guarded Playwright E2E foundations and isolated PR preview fixtures. (@package/infisical-runner, @app/web)
* Document scraper shell, scheduling, Shopify, and utility contracts. (@app/scraper)
* Reject non-positive spinner measurements in PostgreSQL. (@package/database)
* Document GitHub Discord notifier contracts. (@package/github-discord-notifier)
* Prevent concurrent active scraper runs per source and job type. (@package/database, @app/scraper)
* Update Pocket Trash skills to v0.4.0. (@app/web)
* Audit account-erasure requests and terminal transitions. (@app/web, @package/services)
* Document the owner collection-item index evaluation. (@package/database)
* Record the verified non-production lineage of every Neon development and preview branch. (@app/api)
* Record verified provider deletion guarantees in erasure receipts and operational guidance. (@app/api)
* Inject personal database secrets when running database seeds. (@package/infisical-runner)
* Refresh the shared preview database after schema-changing development deployments. (@app/api)
* Render user Markdown through a restricted safe subset and enable sanitized Markdown code highlighting only for trusted help content. (@app/web, @package/markdown)
* Document service foundation contracts. (@package/services)
* Enforce valid verification provenance for account erasure requests. (@package/database)
* Document feature-flag contracts. (@package/feature-flags)
* Prevent case-only duplicate catalog names. (@package/database, @package/services)
* Reject unknown feedback values in PostgreSQL. (@package/database)
* Document database schema tables, relations, enums, and normalized scraper contracts. (@package/database)
* Document Infisical runner contracts. (@package/infisical-runner)
* Keep pull request release labels synchronized with their Changesets. (@package/eslint)
* Updated agent skills (@app/web)
* Document storage contracts. (@package/storage)
* Document logger contracts and live-test behavior. (@package/logger)
* Apply design-system typography to catalog detail descriptions. (@app/web)
* Uploaded static image URLs (@app/web)
* Seed shared non-production databases after migrations. (@package/database, @app/api)
* Document the shared erasure HMAC secret configuration for web and API environments. (@app/api, @app/web)
* Document Markdown conversion contracts. (@package/markdown)

## 0.5.1

### Patch Changes

* Serve responsive navigation covers and site favicons directly from Bunny CDN. (@app/web)
* Load help documents from the shared localization package.
  Only flag preview database changes introduced by the PR in schema, migration,
  or Drizzle configuration files. (@app/web)

## 0.5.0

### Minor Changes

* Add product catalogs, composable finishes, image galleries, filtering, and multiple collections. (@app/web, @app/api, @app/scraper, @package/database, @package/infisical-runner, @package/logger, @package/resources, @package/services)

## 0.4.2

### Patch Changes

* Wait for production deployment and GitHub release before the release command completes. (@app/api, @app/scraper, @app/web)

## 0.4.1

### Patch Changes

* Set Railway production metadata in one request. (@app/scraper)
* Remove stale Expo dependencies from the workspace. (@app/api, @app/scraper, @app/web, @package/database, @package/services)

## 0.4.0

### Minor Changes

* Add an Advent of Code-inspired theme and composable account panels. (@app/web)

### Patch Changes

* Prevent successful Railway releases from failing during deployment verification. (@app/scraper)

## 0.3.1

### Patch Changes

* Validate deploy artifacts before release and publish releases after production succeeds. (@app/api, @app/scraper, @app/web)
* Fix repo lint warnings. (@app/scraper, @app/web, @package/infisical-runner)

## 0.3.0

### Minor Changes

- **pocket-trash.app**: Move web UI text to shared localizations.
- **@pocket-trash/repo**: Allow administrators to permanently delete soft-deleted resources and their stored files.
- **@pocket-trash/repo**: Add the resource directory, management workflows, and streamed uploads.
- **@pocket-trash/repo**: Add resource galleries, organized Bunny storage, and reversible deletion.
- **@pocket-trash/repo**: Add secure multi-file resource uploads, management, and delivery.
- **@pocket-trash/repo**: Sync Clerk usernames for resource attribution.

### Patch Changes

- **@package/services**: Preserve concurrent partial user settings updates.
- **@app/web**: Installed pocket-trash skills v0.1.1
- **@app/scraper**: Filter unchanged scraper items before queueing and run source scrapes hourly.
- **@pocket-trash/repo**: Fix Railway release deployment verification.
- **@pocket-trash/repo**: Add `@pocket-trash/repo` as a repo-level Changesets option and include selected packages in changelog entries.
- **pocket-trash.app**: Add Storybook component stories, coverage support, and a dedicated CI check.
- **pocket-trash.app**: Update Pocket Trash skills to v0.1.2.
- **pocket-trash.app**: Update Pocket Trash skills to v0.2.0.
- **pocket-trash.app**: Update Pocket Trash skills to v0.3.1.
- **@pocket-trash/repo**: Move repo agent skills to the shared skills repo.
- **@pocket-trash/repo**: Use the shared Pocket Trash skill router.
- **@pocket-trash/repo**: Pin shared Pocket Trash skills by version, scope installed skills, and add install/update checks.
- **@pocket-trash/repo**: Added i-have-adhd and ponytail skills

## 0.2.8

### Patch Changes

- Remove temporary branch release testing hooks.

## 0.2.7

### Patch Changes

- Force Vercel Nitro output for release builds.

## 0.2.6

### Patch Changes

- Continue Vercel release output fixes.

## 0.2.5

### Patch Changes

- Fix Vercel release output handling.

## 0.2.4

### Patch Changes

- Fix Vercel release build output.

## 0.2.3

### Patch Changes

- Move repo agent skills to the shared skills repo.

## 0.2.2

### Patch Changes

- Removed mutation output directory in release workflow

## 0.2.1

### Patch Changes

- Use Vercel org IDs in release automation.

## 0.2.0

### Minor Changes

- Sync user settings across web, mobile, and the API.
- Remove the mobile and API runtimes from the repository.
- Rename repo-owned references to Pocket Trash.

### Patch Changes

- Add typecheck to pull request CI.
- Send CI database logs to Axiom.
- ENG-69: add expiring Neon preview branches and document preview cleanup.
  ENG-70: record Neon compute cap targets, restart risk, monitoring, and rollback.
  ENG-71: skip unchanged scraper maker, Grimsmo product, variation, and image writes.
  ENG-72: skip empty queue processor run rows and prune scraper run history.
- Point GitHub notification secrets at the shared GitHub Actions Infisical path.

## 0.1.7

### Patch Changes

- Added GitHub Token to mobile release workflow


## 0.1.6

### Patch Changes

- Fix Vercel release workflow


## 0.1.5

### Patch Changes

- Fix Vercel release builds from the web app root.


## 0.1.4

### Patch Changes

- Fix Vercel production build output detection.


## 0.1.3

### Patch Changes

- Fix Vercel production build output detection.


## 0.1.2

### Patch Changes

- Harden production API health checks.


## 0.1.1

### Patch Changes

- Fix scraper Axiom environment labels.
- Fix release validation for clean GitHub runners.


## 0.1.0

### Minor Changes

- Replace ImageKit with Bunny image storage.
- Limit non-production scraper runs and include all sources.
- Add feature flag management and beta opt-ins.
- Improve logger field metadata.
- Add Clerk authentication to the mobile app.
- Add OpenAPI documentation routes.
- - Add a scheduled Autmog scraper service with producer, queue processor, and dead-letter processing commands.
  - Persist scraper runs, item snapshots, and image processing state through the shared database package.
  - Upload, update, and delete scraper images through shared services-backed ImageKit storage.
  - Add `@package/images` as the shared ImageKit integration package using `@imagekit/nodejs`.
  - Expose image operations from `@package/services` with centralized logger instrumentation.
  - Add `@package/markdown` for shared Markdown conversion of scraped descriptions.
  - Normalize scraped materials, mechanisms, and product types into relational tables.
  - Replace obsolete Autmog scraper columns with canonical maker and product metadata relationships.
  - Add Grimsmo Saga, Rask, Fjell, and Norseman scraping with product variation records.
  - Store scraper images through shared product and optional variation image ownership.
  - Bound Shopify fetch waits and fail interrupted scraper runs so local retries do not stay locked.
  - Add Railway, environment variable, and database documentation for the scraper workflow.

### Patch Changes

- Add a Bunny services audit script.
- Add regenerable infrastructure diagrams.
- Convert the mobile app to shared NativeWind styling.
- Update PR template AI sections.
- Align non-production environments around preview.
- Add Railway scraper production deploys to the release flow.
- Remove legacy Field Log Expo and Autmog static app workspaces.
- Add a pull request template for generated and human-authored sections.


## 0.0.1

### Minor Changes

- Add release automation and API versioning.
