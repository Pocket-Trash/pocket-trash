# Image CDN

Pocket Trash uses Bunny for maker, product, and collection image storage and delivery.
Shared upload, update, and delete behavior lives in `@package/storage` and is
exposed to apps through `@package/services`.

## Bunny Services

Create these Bunny resources:

| Service | Suggested value | Purpose |
| --- | --- | --- |
| Storage Zone | `pocket-trash-storage` | Stores all Pocket Trash files. |
| Storage tier | Standard | Keeps storage simple for the initial launch. |
| Primary region | New York | Closest default region for North American users. |
| Pull Zone | `pocket-trash` | CDN delivery for the Storage Zone. |
| Optimizer | Enabled | Enables cached query-based transformations. |
| Dynamic Images API | Enabled | Supports width/format/quality query transforms. |
| Custom hostname | `cdn.pocket-trash.app` | Serves images from the Pocket Trash domain. |

Use the Storage Zone password from Bunny Storage Zone -> Access -> API/HTTP as
`BUNNY_STORAGE_ACCESS_KEY`. Do not use the global Bunny API key for runtime image
uploads.

## Resource Storage Operations

Resource uploads share the same Storage Zone, Pull Zone, and CDN hostname.
Assign each deployment its own `BUNNY_RESOURCE_FOLDER_PREFIX`:

| Environment | Prefix |
| --- | --- |
| Production | `resources/files` |
| Local development | `resources/dev` |
| Shared preview | `resources/preview` |
| Isolated PR preview | `resources/preview/pr-<number>` |

Previews with an isolated PR database use the matching isolated prefix, which
the close workflow deletes. Other PR previews use the shared preview prefix.

Run `pnpm resources:reconcile-storage` to preview moves and orphan deletions
across non-production Neon branches. Review the output, then rerun with
`pnpm resources:reconcile-storage -- --apply`. Production is always skipped.
The command maps local, shared-preview, and PR-preview branches to the prefixes
above and protects database references, active upload reservations, and queued
deletions. It deletes only under `resources/preview/` and `images/preview/`.
Files it copies out of a production or development folder keep their original,
because this command cannot see production or local database references.

## Runtime Env Vars

| Variable | Suggested value | Notes |
| --- | --- | --- |
| `IMAGE_STORAGE_PROVIDER` | unset, defaults to `bunny` | Set only to override provider selection. Unsupported values fail fast. |
| `BUNNY_IMAGE_FOLDER_PREFIX` | production `images`; local `images/dev`; shared preview `images/preview`; isolated PR preview `images/preview/pr-<number>` | Complete image namespace prepended to upload folders. |
| `BUNNY_CDN_BASE_URL` | `https://cdn.pocket-trash.app` | Shared public delivery root. |
| `BUNNY_STORAGE_ZONE_NAME` | `pocket-trash-storage` | Shared Storage Zone name. |
| `BUNNY_STORAGE_ENDPOINT` | `https://ny.storage.bunnycdn.com` | Use the endpoint shown in Bunny if it differs. |
| `BUNNY_STORAGE_ACCESS_KEY` | Storage Zone password | Secret. Required outside dry-run mode. |

Complete account erasure uses `BUNNY_API_KEY`, `BUNNY_PULL_ZONE_ID`, and
`BUNNY_CDN_TOKEN_KEY` in addition to the Storage Zone password. It refuses to
run while Pull Zone Perma-Cache is configured, rejects every `products` path,
purges each exact delivery URL, and verifies both Storage and CDN return a
missing response. Purging an original also invalidates its Dynamic Images
variants.

## Upload Behavior

Upload folders are built from:

```text
{BUNNY_IMAGE_FOLDER_PREFIX}/{entity}/{id}/{sha256}.{ext}
```

Pocket Trash validates the source format, dimensions, and 25 MiB size limit,
then uploads the original bytes to Bunny Storage with their original format.
Bunny Optimizer performs conversion, resizing, and compression at delivery time.

| Environment | Folder prefix | Lifetime |
| --- | --- | --- |
| Production | `images` | Long term. |
| Preview with isolated PR DB | `images/preview/pr-<number>` | Ephemeral. Delete when the PR closes or merges. |
| Preview using shared staging DB | `images/preview` | Long term non-production. |
| Local dev | `images/dev` | Shared local development namespace. |

## Image Paths

Display images use `{BUNNY_IMAGE_FOLDER_PREFIX}/{entity}/{id}/{sha256}.{ext}`.
The entity values are `makers`, `products`, `collections`, `collection-items`, and `resources`.
Uploaded filenames use the SHA-256 of the original bytes and the original extension.

Scraper images use the same path builder. Canonical Autmog pen images use their
catalog product ID as the owner. The remaining Grimsmo knife staging writers use
`tmp_products.id` for products and `<tmp-products-id>-<tmp-product-variations-id>`
for variations. Previously persisted URLs are not automatically rewritten. New
or retried uploads use the original file extension and byte hash.

## Delivery And Transforms

Stored image URLs are built from `BUNNY_CDN_BASE_URL` and the object path.
`BUNNY_CDN_BASE_URL` must include the public Storage Zone path when the CDN
serves one. Thumbnail URLs use Bunny Dynamic Images query transforms, for
example:

```text
https://cdn.pocket-trash.app/images/products/1000/image.webp?width=500&format=webp&quality=85
```

Bunny CDN caches served files and Optimizer transformations.

## CI Behavior

The API deploy workflow assigns the preview image prefix before Playwright:

- Mutation-relevant PR previews get
  `BUNNY_IMAGE_FOLDER_PREFIX=images/preview/pr-<number>`; other previews use
  `images/preview`.
- Preview seed rows reference immutable objects under `images/preview`.
  Missing baseline objects are populated once from the reviewed import cache;
  unchanged previews do not copy the full image set. These rows are marked as
  storage-non-owned, so deleting or replacing them never queues the shared
  object. Isolated-preview replacement uploads use the PR-specific prefix as
  copy-on-write objects.
- DB-changing PR scraper previews set `SCRAPER_CRON_ENABLED=true` because they
  need schema-aware scraping. PRs without DB changes set
  `SCRAPER_CRON_ENABLED=false`.

The cleanup workflow removes branch-specific Vercel `BUNNY_IMAGE_FOLDER_PREFIX` when
the PR closes. Isolated PR image folders under `/images/preview/pr-<number>` are
deleted from Bunny Storage.

## Central storage package

`@package/storage` replaces `@package/images` and `@package/resources`. It owns
Bunny transport, upload validation and targets, signed downloads, image delivery
URLs, deletion, and preview cleanup. Images retain their original bytes, MIME
type, extension, and dimensions in storage. AVIF, JPEG, PNG, and WebP inputs are
supported up to 25 MiB and 80 million pixels. The API handles user uploads; the
scraper imports this package through services for its own uploads only. No
service calls the scraper, and no always-on Node processor is needed.

### Bunny Dynamic Image API

Enable both Bunny Optimizer and **Dynamic Image API** on the Pull Zone.
`imageDeliveryUrl` adds `format=webp&quality=85` to image URLs, including signed
catalog and resource image URLs. Thumbnail URLs additionally request `width=500`.
Original resource-file downloads retain their existing URLs without transforms.
See [Dynamic Image API](https://bunny.net/docs/optimizer/dynamic-images/overview).

Full-size image URLs omit an explicit width so Smart Image Optimization uses the
configured dashboard limits: **2000 px desktop width**, **1000 px mobile width**,
and **85 quality** for both. These are width limits, not longest-edge limits.
Bunny preserves the stored original and caches transformed variants at the edge.
Existing objects do not require a conversion or storage migration.

Cloudflare Image Transformations, temporary source objects, and API signing keys
for processing are unnecessary. Existing signed-download credentials remain in
the web/services configuration. No scraper deployment or scheduler changes are
required.

Preview cleanup runs `pnpm --filter @package/storage cleanup:preview` once to delete both isolated image and resource prefixes.

## Shared paths and signing

The scraper and upload service use the same validated image path builder:
`{BUNNY_IMAGE_FOLDER_PREFIX}/{entity}/{entityId}/{name}.{ext}`.
Entities are `makers`, `products`, `collections`, `collection-items`, and `resources`.
Uploaded names are the SHA-256 of the original bytes. Scraper names use the source image ID when available, otherwise the same SHA-256 rule. Variation owner keys remain unchanged.

`BUNNY_IMAGE_FOLDER_PREFIX` is required by the API Worker as well as the scraper and web storage configuration. The deploy workflow sets it alongside the resource prefix for each environment.

The services `signImages` helper signs uploaded maker, product, collection,
collection-item, and resource images at render, then applies Bunny Dynamic Image
API parameters. Tokens last 120 seconds. Scraper delivery is unchanged.

### Image tokens

`signImageUrl` signs image links with `token_ignore_params=true`, following
Bunny's [advanced token authentication](https://bunny.net/docs/cdn/security/token-authentication/advanced).
The signature covers the path, the expiry, and `token_ignore_params=true`, so
`format`, `quality`, and `width` added after signing keep the link valid.
Resource file downloads use `signResourceUrl`, which signs no query parameters.
The web app, the User API, and the resources service all use `signImageUrl` for
images.

Search results store image links without a token. The shared search service
signs links under `images/` when it returns them, so the web `searchPublic` and
the API's `GET /api/v0/search` both return signed links. Clerk profile pictures
and `assets/` links pass through unchanged.

Preview seeding checks shared images through Bunny Storage with the Storage
Zone password, because the CDN rejects unsigned image requests once tokens are
enforced.

### Enforcement order

1. Release signed image links to the web app and the API Worker, which deploy
   separately, and update open preview branches.
2. Enforce tokens on `images/preview/*` for `cdn.pocket-trash.app` and
   `pocket-trash.b-cdn.net`. Keep `assets/*` open.
3. In a preview, check that a signed card image returns 200, an unsigned one
   returns 403, seeding passes, and an API image and API search result load.
4. Enforce tokens on `images/*` and repeat the checks in production.

**Rollback:** turn enforcement off in Bunny first, then roll back the web app
or the API Worker. Rolling back code while enforcement is on breaks images.
