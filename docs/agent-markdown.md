# Markdown pages for agents

AI agents that fetch a page for a person get Markdown at the same address. Browsers still get HTML.

## Which requests get Markdown

`apps/web/src/lib/agent-markdown/request.ts` decides. A `GET` or `HEAD` request gets Markdown when:

- its `Accept` header ranks `text/markdown` at least as high as HTML (wildcards never count);
- its User-Agent belongs to an agent that fetches for a person: Claude, Claude Code, ChatGPT, Perplexity, Antigravity or Grok, unless `Accept` gives Markdown `q=0`; or
- its address ends in `.md`, such as `/privacy.md`. `/index.md` is the homepage. A profile page, `/users/<name>`, has no `.md` address, because a username can end in `.md`. Pages under a profile keep theirs.

Crawlers such as ClaudeBot, API routes and server functions are left alone.

## How a request is served

`apps/web/src/server.tsx` sends agent requests to a second TanStack Start handler:

1. The request is signed out. Cookies, `Authorization`, `sec-fetch-*` headers and `__clerk_*` query values are removed, and `Accept` becomes `*/*`. Agents therefore see only what a signed-out visitor sees, and Clerk never redirects them to a handshake.
2. The page's normal guards and loaders run.
3. `apps/web/src/lib/agent-markdown/response.ts` formats the deepest matched route with its entry in `markdownPages`. A missing page gets a Markdown 404. A failed loader, or anything the handler throws, is logged and gets a Markdown 500. A page without an entry gets its signed-out HTML.

Every agent response, redirects included, sends `Cache-Control: private, no-store`, `Vary: Accept, User-Agent` and `X-Robots-Tag: noindex`. Same-site redirects keep `.md` when the agent used it. HTML responses also send `Vary: Accept, User-Agent`.

## Add Markdown to a page

1. Add a formatter to `markdownPages` in `apps/web/src/lib/agent-markdown/pages.ts`, keyed by the route ID. It receives the route's `loaderData`, `params` and `search`, and returns Markdown, or `undefined` for a 404. Large pages can keep their formatter in its own file, as the trends pages do in `trends.ts`.
2. Build the Markdown from loader data only. Never fetch more data in the formatter, so the route's guards and privacy checks stay the only gate. When the page filters its data in the component, move that filtering into a shared function so both show the same numbers, as `apps/web/src/lib/public-trends.ts` does.
3. Reuse existing localization keys in the default locale. Add missing keys in a `localizations` PR first.
4. Remove the route from `pending` in `apps/web/src/lib/agent-markdown/routes.test.ts`, and add a test that formats the page through `markdownResponse`.

A new route fails `routes.test.ts` until it has a formatter, a pending ticket or a named exclusion.

## Images, names and user text

Use the helpers in `apps/web/src/lib/agent-markdown/format.ts`, as the catalog pages in `catalog.ts` do:

- `imageSection` lists a detail page's images in display order: the signed link, what the image shows, its file name, and the original file's type and size, because the link delivers WebP. A line under the list says when the links expire, 120 seconds after the page loaded.
- `leadImage` links a list entry's first image. Lists show only that one image.
- Both print a link only when it carries a token and an expiry, so an unsigned address in the loaded data is never printed, and both skip trashed images.
- `userText` cleans descriptions and notes through the same sanitizer the page uses. `text` escapes names, and `externalHref` accepts only `http` and `https` addresses.
- Print owner names only when the owner's profile is public.

## Credits

`prefersMarkdown` is adapted from [agent-readable](https://github.com/gauge-sh/agent-readable), and the User-Agent list from [Mintlify's agent-traffic](https://github.com/mintlify/agent-traffic). Both are MIT licensed; the notices are in `request.ts`.
