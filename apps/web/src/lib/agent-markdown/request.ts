/*
 * `prefersMarkdown` is adapted from agent-readable
 * (https://github.com/gauge-sh/agent-readable).
 * Copyright (c) 2026 Gauge and contributors.
 *
 * The User-Agent patterns are adapted from Mintlify's agent-traffic
 * (https://github.com/mintlify/agent-traffic).
 * Copyright (c) 2026 Mintlify, Inc.
 *
 * Both are used under the MIT License:
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

/** User agents that fetch a page for a person: Claude, ChatGPT, Perplexity, Antigravity and Grok. */
const agentUserAgent =
  /^Claude-User \(claude-code\/[\d.]+|^claude-code\/[\d.]+|compatible; Claude-User\/|^Claude-User$|\bChatGPT-User\/|\bPerplexity-User\/|\bGoogle-Jetski-Antigravity\b|\bgrok-agent\//iu;

/** Profiles have no `.md` address, because a username can end in `.md`. Pages under a profile keep theirs. */
const profilePath = /^\/users\/[^/]+\/?$/u;

/** A signed-out request for a page's Markdown. */
export type MarkdownRequest = {
  /** Whether the agent used a `.md` address, which redirects keep. */
  mdSuffix: boolean;
  /** Cleaned request for the page, without credentials. */
  request: Request;
};

/**
 * Parses an `Accept` header into media ranges and qualities.
 *
 * @param accept - Raw `Accept` header.
 * @returns Lowercase media ranges with their `q` values.
 */
function mediaRanges(accept: string) {
  return accept
    .toLowerCase()
    .split(",")
    .map((part) => {
      const [type = "", ...parameters] = part.trim().split(";");
      const qualities = parameters
        .map((parameter) => parameter.trim())
        .filter((parameter) => /^q\s*=/u.test(parameter));
      const raw = qualities[0]?.replace(/^q\s*=\s*/u, "") ?? "";
      const q =
        qualities.length === 0
          ? 1
          : qualities.length === 1 &&
              /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/u.test(raw)
            ? Number(raw)
            : 0;
      return { q, type: type.trim() };
    });
}

/**
 * Checks whether `Accept` ranks Markdown at least as high as HTML. Wildcards
 * never select Markdown.
 *
 * @param accept - Raw `Accept` header.
 * @returns Whether the client prefers Markdown.
 */
function prefersMarkdown(accept: string) {
  const ranges = mediaRanges(accept);
  /**
   * Finds the quality for a media type, with exact types overriding wildcards.
   *
   * @param type - Media type such as `text/html`.
   * @returns Highest quality at the most specific matching level.
   */
  const quality = (type: string) => {
    for (const match of [type, `${type.split("/")[0]}/*`, "*/*"]) {
      const found = ranges.filter((range) => range.type === match);
      if (found.length) return Math.max(...found.map(({ q }) => q));
    }
    return 0;
  };
  const markdown = Math.max(0, ...markdownRanges(ranges).map(({ q }) => q));
  return (
    markdown > 0 &&
    markdown >= Math.max(quality("text/html"), quality("application/xhtml+xml"))
  );
}

/**
 * Selects the exact Markdown media ranges.
 *
 * @param ranges - Parsed media ranges.
 * @returns Ranges for `text/markdown` or `text/x-markdown`.
 */
function markdownRanges(ranges: ReturnType<typeof mediaRanges>) {
  return ranges.filter(({ type }) =>
    ["text/markdown", "text/x-markdown"].includes(type),
  );
}

/**
 * Recognises an agent's page request and builds a signed-out copy of it.
 * API routes, server functions and other methods are left alone.
 *
 * @param request - Incoming request.
 * @returns The cleaned Markdown request, or `null` for a normal request.
 */
export function toMarkdownRequest(request: Request): MarkdownRequest | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/_serverFn") ||
    request.headers.has("x-tsr-serverfn")
  )
    return null;

  const accept = request.headers.get("accept") ?? "";
  const mdSuffix =
    url.pathname.endsWith(".md") && !profilePath.test(url.pathname);
  const rejectsMarkdown = markdownRanges(mediaRanges(accept)).some(
    ({ q }) => q === 0,
  );
  if (
    !mdSuffix &&
    !prefersMarkdown(accept) &&
    (rejectsMarkdown ||
      !agentUserAgent.test(request.headers.get("user-agent") ?? ""))
  )
    return null;

  if (mdSuffix) {
    const page = url.pathname.slice(0, -".md".length);
    url.pathname = page === "/index" ? "/" : page;
  }
  for (const name of [...url.searchParams.keys()])
    if (name.startsWith("__clerk_")) url.searchParams.delete(name);

  const headers = new Headers(request.headers);
  for (const name of [...headers.keys()])
    if (
      name === "cookie" ||
      name === "authorization" ||
      name.startsWith("sec-fetch-")
    )
      headers.delete(name);
  headers.set("accept", "*/*");

  return {
    mdSuffix,
    request: new Request(url, {
      headers,
      method: request.method,
      signal: request.signal,
    }),
  };
}

/**
 * Adds `.md` to a same-site redirect target, so agents that used a `.md`
 * address stay on Markdown.
 *
 * @param location - Redirect `Location` header.
 * @param requestUrl - URL the agent requested.
 * @returns The rewritten location, or the original for other sites and profiles.
 */
export function markdownLocation(location: string, requestUrl: string) {
  const origin = new URL(requestUrl).origin;
  const target = new URL(location, requestUrl);
  if (
    target.origin !== origin ||
    profilePath.test(target.pathname) ||
    target.pathname.startsWith("/api/")
  )
    return location;
  const page = target.pathname.replace(/\/+$/u, "");
  return `${page === "" ? "/index" : page}.md${target.search}${target.hash}`;
}
