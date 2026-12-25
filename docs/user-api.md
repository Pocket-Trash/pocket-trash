# User API

Signed-in users can read and change their own collections, items, and settings, add and edit catalog products, read and clear their own notifications, read, submit, and vote on feedback, share resources, and browse other users' public collections, makers, and materials, through `/api/v0`. The live OpenAPI document at `/api/v0/openapi.json` and the docs at `/api/v0/docs` (also reachable at `/api/docs`) list every route, field, and response. The docs page hides internal webhook, log, and push routes, which carry `x-internal: true` and stay in `openapi.json`. This page covers the rules the schemas cannot show.

## Sign-in

Send one of these as `Authorization: Bearer <credential>`:

- **API key.** Create a Clerk user API key (it starts with `ak_`). The API ignores `Origin` for keys. This is the credential for agents and scripts.
- **Session token.** The web app's Clerk session token, with the web app's origin in `Origin`. The token must be issued for that origin.

```sh
curl https://api.pocket-trash.app/api/v0/collections \
  -H "Authorization: Bearer ak_..."
```

A key acts as its user, with full access to everything that user can read, change, or delete; keys have no scopes. The API checks every key with Clerk on every request, so a revoked key fails on the next call. Organization keys are rejected. The live notifications socket accepts session tokens only.

A missing, invalid, revoked, or expired credential, a session token from another origin, an account being erased, or an API key of a banned account gets `401`.

The collection, item, catalog, product, notification, settings, feedback, resource, and public browsing routes send no CORS headers, so a browser page cannot call them across origins, including the web app. Agents, scripts, and servers are not affected: CORS only applies in browsers.

The collection, item, catalog, product, notification, settings, feedback, resource, and public browsing routes act as a regular user, even for staff accounts: another user's private collection or item returns `404`. The storage routes keep a session token's real role; an API key always acts as a regular user.

## Rate limits

| Routes | Limit |
| --- | --- |
| `GET` routes | 300 requests per user per 60 seconds |
| Writes, upload sessions, and file deletion | 120 requests per user per 60 seconds |
| Requests with an API key | 300 per IP address per 60 seconds, checked before Clerk verifies the key |
| All API key verifications | A shared cap per Cloudflare location, below Clerk's own limit. Over it, the API returns `503` with `Retry-After: 10` |
| `GET /notifications/live` socket connects | 10 per user per 60 seconds, because each connect spends a Durable Object request from the account's shared daily allowance. The realtime hub also refuses a 101st open socket for one account with an empty `429`, and returns an empty `503` when it holds 32,768 sockets |

Over the limit, the API returns `429` with `Retry-After: 60`. Counts are kept separately in each Cloudflare location, so treat the limits as approximate.

## Errors

Every error body is `{ "error": "<code>" }`. Validation errors add `fieldErrors`, keyed by the full field path, such as `metadata.priceSold`. The messages are the web app's `web.*` localization keys.

| Status | When |
| --- | --- |
| 400 | The path, query, or body is not valid |
| 401 | Missing, invalid, or revoked credential, a session token from a disallowed origin, an account being erased, or an API key of a banned account |
| 404 | The record in the path is missing or belongs to someone else |
| 409 | The product is already owned and not confirmed, or a collection name is taken |
| 413 | The JSON body is over 256 KB |
| 422 | A collection rule rejects the write, an ID in the body is not usable, or the feedback limit is reached; `message` says which |
| 429 | The rate limit was reached |
| 500 | Anything else, including a Clerk outage while verifying an API key |
| 503 | Too many API key verifications across all callers, or Clerk rate-limited them; retry after `Retry-After` (10) seconds |

## Image links

Links to uploaded images expire 120 seconds after the response, including `imageUrl` in `GET /search` results. Profile pictures and `assets/` links do not expire. Fetch the record again for a fresh link. You may change `format`, `quality`, and `width` on a link without breaking it.

## Adding an item with a photo

1. `GET /products?query=autmog 36` finds the product with its material and finish IDs, including your own pending and private products.
2. `POST /collection-items` returns `collectionItemId`.
3. `POST /storage/upload-sessions` with target `collection_item` and that ID.
4. `PUT` the file bytes to the session.
5. `POST /storage/upload-sessions/{id}/complete`.

Fields that can be `null` default to `null` when you leave them out, so a slider needs no button fields. Send `newCollection` instead of `collectionId` to create the collection in the same request.

## Confirmations

- Adding a product you already own returns `409` with `duplicateCounts`, the number you own of each product. Send the same body with `confirmed: true` to add it anyway. This also stops most double adds when a client retries.
- Deletes need `confirmed: true` in the body.
- Deleting a collection also needs `destinationCollectionId`: an ID moves the items to another of your collections, and `null` deletes them. `null` also deletes sold and gifted items, which `itemCount` leaves out. `GET /collections/{collectionId}/deletion-context` returns the real number.

## Edits

Edits use `PATCH`. A field you leave out stays as it is, and `null` clears it. `metadata` and `ownership` replace the saved values when you send them, except that `metadata` without `notes` keeps the saved notes.

- Read the item first and send back only what changes. Send `finishOptionId`, not the item's own finish row ID.
- `isPrivate` makes a collection or item private or public. An installed part, such as a button in a spinner, keeps its parent's privacy: sending its `savedIsPrivate` back is not a change, and a different value is rejected.
- A product type that needs a material rejects `materialAssignmentId: null`. A fountain pen accepts it only with a non-empty `materialAssignmentIds`. An installed button rejects `installedButton.materialAssignmentId: null`.
- Changing `installedRefillProductId` clears `installedRefillOfferingId` unless you send both.

### Prices and sold items

The API returns `400` instead of changing sale data without warning:

- With `metadata`, send both `pricePaid` and `priceSold`. `null` clears a price.
- On a sold item, `metadata` that drops the `sold` status must also say what happens to the sale:
  - To undo the sale, send `ownership` for the latest period with `effectiveEndDate: null` and `exitReason: null`. The API reopens that period and ignores other `ownership` changes in the same request.
  - To record a different ending, send `ownership` with another `exitReason`, or with `periodId: null` to start a new ownership period.
- With `metadata`, `ownership.periodId` must be the latest period. Prices are saved to the period you send, while reads show the latest one.

## Reading items

`GET /collection-items` leaves out sold, gifted, and lost items unless you pass `includeDeparted=true`; each item's `current` says whether you still own it. Deleting a departed item returns `404`.

## Notifications

`GET /notifications/unread-count` returns the badge count as `unreadCount`. `GET /notifications?page=1` lists 20 per page, newest first; reading a page does not mark it read. Send the IDs you showed to `POST /notifications/read`, up to 20 at a time. It ignores IDs that are not yours and returns the unread count that is left. `message` is Markdown: sanitize it before rendering it as HTML.

## Settings

`GET /settings` returns the defaults with `hasSavedSettings: false` until the user saves something. `PATCH /settings` needs at least one field; an empty patch returns `400` with `fieldErrors` under the empty key `""`. `isProfilePublic` makes the profile public, and `publishTrends` makes trends public only while the profile is public, so change them only when the user asks. `locale: null` clears the saved language, but the web app saves the language it is showing again on the next visit. Account deletion and beta features stay in the web app.

## Feedback

Before `POST /feedback`, send the title to `POST /feedback/similar` and vote on a match instead of submitting a duplicate. Staff review new feedback before other users see it. A user with 60 open requests (pending, requested, planned, or in progress) gets `422` with `message: "web.feedback.new.limit"`. `GET /feedback` and `GET /feedback/completed` return at most 40 items; use `search` to narrow them. `POST /feedback/{feedbackId}/vote` toggles your vote, so a retry undoes it: read `hasVoted` in the response. The submitter's own vote stays. Only requested, planned, and in-progress feedback takes votes; others return `404`.

## Products

`POST /catalog/products` adds a product with the same fields as the web product form; staff review it before other users see it. Read IDs for makers, materials, finishes, mechanisms, and other lookups from `GET /catalog/options`. When products of the same type and maker share most of the name's words, the API returns `409` with `error: "similar"` and those products instead of adding it: check whether one is the product, then send the same body with `confirmed: true` to add it anyway. Each user can add 10 products in 24 hours, counting products added in the web app; past that, the API returns `429` with `error: "daily_product_limit"`. Other rule failures, such as an ID that does not exist, return `422` with the reason in `message`; a `compatibleButtonId` that is missing or has a different diameter returns `400` with `fieldErrors`.

`PUT /catalog/products/{productId}` replaces the fields of a product you added with the create fields. `aliases`, `compatiblePartProductIds`, `magnetConfiguration`, and `refillCompatibility` are required, because the edit replaces them: send the current values to keep them. `productTypeSlug` must match the product's type; a different type returns `404`.

To build an edit from a product response, map these fields and copy the rest by name:

| Response | Edit body |
| --- | --- |
| `maker.id`, `productType.slug` | `makerId`, `productTypeSlug` |
| `compatibleButton.id` | `compatibleButtonId` |
| `includedInsert.id`, `includedPlate.id` | `includedInsertProductId`, `includedPlateProductId` |
| `compatibleParts[].id` | `compatiblePartProductIds` |
| `actuatedMechanisms[].id`, `actuatingParts[].id` | `actuatedMechanismProductIds`, `actuatingPartProductIds` |
| `productLinks[].url` | `productLinks` (URLs) |
| `materials[]` | `materialAssignments[]`, with each material's `id` as `materialId` and its specific's `id` as `materialSpecificId` |
| `finishOptions[]` | `finishOptions[]`, with `colorEffectId`, `colorIds`, `finishIds`, and `patternId` |

Leave out `id`, `slug`, `images`, `approvalStatus`, `isPrivate`, `clickCount`, `compatiblePens`, `refillOfferings`, and the timestamps; the body rejects unknown fields. `PUT .../visibility` makes it private or public, unless staff made it private. `DELETE /catalog/products/{productId}` with `confirmed: true` deletes it for good; a product that items or other products use returns `409`. Upload product images through the storage routes. `DELETE /catalog/images/{targetType}/{imageId}` moves an image to your trash, `GET /catalog/images/trash` lists the trash, and `POST /catalog/images/{targetType}/{imageId}/restore` brings one back. Deleting through the storage routes is permanent.

## Trends

`GET /trends/public/{chart}` reads one public chart; its shape depends on `chart`. `GET /trends/public/activity` and `GET /trends/public/lifecycle` need `range`. Catalog charts (`catalog-materials`, `product-types`, `pen-refills`) count products exactly. Collection charts round counts to 5 and leave out small categories, flagged by `hasSuppressedValues`, so a missing category is not zero. `activity`, `lifecycle`, `spinners`, and `sliders` show small collection counts as `null`. Snapshot charts return `null` until the first snapshot. `GET /trends/me/{chart}?range=` reads your own charts. `GET /trends/users/{username}` returns a user's public item statuses (the web page's other charts come with public browsing) only while their profile is public and they publish trends; otherwise `items` is empty.

## Browsing other collectors

These routes show what the web app shows you about other users, under the same privacy rules: private collections, items, notes, and prices stay hidden, and a private profile's `username` is `null`. The collection and item routes under `/collectors/{userId}/collections` also return your own private collections and items; the lists of collectors, makers, materials, and product items show public records only.

`GET /collectors` lists collectors and their collections; `GET /collectors/{userId}` adds their items, and `GET /collectors/{userId}/collections/{collectionId}` and `.../items/{collectionItemId}` read one collection or item. Installed parts appear as item IDs; read each through the item route. `GET /users/{username}` turns a public username into its `userId`.

`GET /makers`, `GET /makers/map`, `GET /makers/{makerSlug}`, `GET /materials`, and `GET /materials/{materialSlug}?specific=` read the maker and material pages. A maker's `location` is the address the maker publishes, or `null`; its coordinates are rounded to 2 decimals, about 1 km, and come from OpenStreetMap (© OpenStreetMap contributors, ODbL). `GET /makers/map` returns the located makers the web maker map shows, each with its `id` (as in search results), city, region and country, and the slugs of its top-level product types. `GET /makers/{makerSlug}` also returns the maker's `phone`, as `e164` and an international `display` form, or `null`, and its `links`, websites and social links in display order; `rootUrl` stays the main website. Its `logo` has a `light` and a `dark` version, each with `url`, `width` and `height`, or `null`; with only one, show it in both themes. `GET /products/{typeSlug}` lists every product of a type, and `GET /products/{typeSlug}/{productSlug}/items` lists that product's items in collections you can see. `GET /search?query=` searches public records as the web search page does; `href` is the web app path of each hit.

## Resources

`GET /resources` lists the resources you can see; repeat `category` (a slug, up to 10) to filter. `GET /resources/mine` and `GET /resources/trash` list your own. `POST /resources/{resourceId}/files/{fileId}/download` and `.../versions/{versionId}/download` return a signed link that expires, and count one download, so they use the write limit. A version with one file has no ZIP; download the file instead. Category filters are slugs such as `guides`.

Uploads are `multipart/form-data` with repeated fields: `POST /resources` takes `name`, `description`, `categories`, 1 to 10 `files`, 1 to 10 `images`, and `isPrivate=true` to keep it to yourself from the start. `PUT /resources/{resourceId}` replaces the details and images: list kept images in `retainedImageIds` and send new ones as `images`. `POST /resources/{resourceId}/versions` takes new `files`. The API holds the whole request in memory, so an upload request, files and images together, may be at most 16 MB. Field errors use the key `error.generic`; a service rejection returns `422` with a service message or `invalid_request` in `message`. If an upload fails partway, the resource stays locked for new uploads (`409 upload_in_progress`) for up to an hour.

A resource you cannot see or change returns `404`, and so does changing the visibility of one staff made private (`isAdminPrivate: true`). Deleting moves it to your trash; `POST /resources/{resourceId}/restore` brings it back.

