import { htmlToText } from "../lib/text.js";
import { isMatthewImageUrl, isMatthewSourceUrl } from "./urls.js";

/** One HTTP call routed through the maker's shared request budget.
 * @param url - Absolute URL to request.
 * @param init - Explicit request headers, redirect policy, and cancellation.
 * @returns The original response, without implicit redirects.
 */
export type MatthewRequest = (
  url: string,
  init?: RequestInit,
) => Promise<Response>;

/** Bounded read result separating absence, policy blocks, and transient errors. */
export type MatthewReadResult = {
  /** Outcome recorded independently of discovery hints. */
  status:
    | "ok"
    | "not-found"
    | "soft-404"
    | "robots-blocked"
    | "transient"
    | "unavailable";
  /** Final requested URL after explicitly budgeted redirects. */
  url: string;
  /** Actual HTTP status, or zero when no HTTP response was received. */
  httpStatus: number;
  /** Public source text, present only for successful reads. */
  body?: string;
  /** Minimum delay before another attempt, in milliseconds. */
  retryAfterMs?: number;
};

/** Stops a development crawl without treating the unfinished candidate as missing. */
export class MatthewRequestLimitError extends Error {
  /** Creates the resumable request-cap signal. */
  constructor() {
    super("Matthew source request limit reached.");
    this.name = "MatthewRequestLimitError";
  }
}

/** Public-source fetcher with robots checks, bounded bodies, and explicit redirects. */
export class MatthewSourceClient {
  /** HTTP transport whose requests already share the distributed budget. */
  private readonly request: MatthewRequest;
  /** Optional caller cancellation signal. */
  private readonly signal?: AbortSignal;
  /** Maximum HTTP calls including robots, redirects, and repeated attempts. */
  private readonly requestLimit: number;
  /** HTTP calls started during this invocation. */
  private calls = 0;
  /** Successful robots policies cached only for this invocation. */
  private readonly policies = new Map<string, string>();

  /** Creates a bounded source client.
   * @param options - Budgeted transport, caller signal, and optional request cap.
   */
  constructor(options: {
    /** Shared-budget HTTP transport. */
    request: MatthewRequest;
    /** Optional caller cancellation. */
    signal?: AbortSignal;
    /** Maximum calls, including robots and redirects. */
    requestLimit?: number;
  }) {
    this.request = options.request;
    this.signal = options.signal;
    this.requestLimit = options.requestLimit ?? Number.POSITIVE_INFINITY;
  }

  /** Reads public HTML/XML while respecting robots and counting every request.
   * @param value - Reviewed maker or Wayback URL.
   * @returns A classified response; request caps and caller cancellation reject.
   * @rejects When cancellation or the per-invocation HTTP cap stops the crawl.
   */
  async read(value: string): Promise<MatthewReadResult> {
    this.signal?.throwIfAborted();
    let url = value;
    try {
      for (let redirects = 0; redirects <= 5; redirects += 1) {
        if (!isMatthewSourceUrl(url))
          return { status: "robots-blocked", url, httpStatus: 0 };
        const parsed = new URL(url);
        const robots = await this.robots(parsed.origin);
        if (!robotsAllows(robots, `${parsed.pathname}${parsed.search}`))
          return { status: "robots-blocked", url, httpStatus: 0 };
        const response = await this.fetch(url);
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          const location = response.headers.get("location");
          await response.body?.cancel();
          if (!location)
            return { status: "unavailable", url, httpStatus: response.status };
          url = new URL(location, url).href;
          continue;
        }
        if (response.status === 404 || response.status === 410) {
          await response.body?.cancel();
          return { status: "not-found", url, httpStatus: response.status };
        }
        if (
          [408, 425, 429].includes(response.status) ||
          response.status >= 500
        ) {
          await response.body?.cancel();
          return {
            status: "transient",
            url,
            httpStatus: response.status,
            retryAfterMs:
              retryAfterMs(response.headers.get("retry-after")) ?? 60_000,
          };
        }
        if (!response.ok) {
          await response.body?.cancel();
          return { status: "unavailable", url, httpStatus: response.status };
        }
        const body = await boundedText(response);
        return {
          status: isMatthewSoft404(body) ? "soft-404" : "ok",
          url,
          httpStatus: response.status,
          body,
        };
      }
      return { status: "transient", url, httpStatus: 0, retryAfterMs: 60_000 };
    } catch (error) {
      if (error instanceof MatthewRequestLimitError || this.signal?.aborted)
        throw error;
      const detail = error as {
        /** Shared-budget cooldown remaining in milliseconds. */
        retryAfterMs?: number;
        /** Upstream or shared-backoff HTTP classification. */
        httpStatus?: number;
      };
      return {
        status: "transient",
        url,
        httpStatus: detail?.httpStatus ?? 0,
        retryAfterMs: detail?.retryAfterMs ?? 60_000,
      };
    }
  }

  /** Downloads a known public image with robots checks and explicitly budgeted redirects.
   * @param value - Reviewed maker, archive, or Squarespace media URL.
   * @returns Streaming image response; shared image services validate bytes and storage.
   * @rejects When policy, redirects, backoff, cancellation, or HTTP prevents download.
   */
  async download(value: string): Promise<Response> {
    let url = value;
    for (let redirects = 0; redirects <= 5; redirects += 1) {
      this.signal?.throwIfAborted();
      if (!isMatthewImageUrl(url))
        throw new Error(
          "Matthew image redirect left the public source boundary.",
        );
      const parsed = new URL(url);
      if (
        !robotsAllows(
          await this.robots(parsed.origin),
          `${parsed.pathname}${parsed.search}`,
        )
      )
        throw new Error("Matthew image is excluded by robots.");
      const response = await this.fetch(url, "image/*");
      if (![301, 302, 303, 307, 308].includes(response.status)) return response;
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) throw new Error("Matthew image redirect has no location.");
      url = new URL(location, url).href;
    }
    throw new Error("Matthew image redirect limit reached.");
  }

  /** Fetches one request with a hard timeout and no implicit redirects.
   * @param url - Absolute source URL.
   * @param accept - Supported source media types.
   * @returns A response whose body remains bounded by its caller.
   * @rejects When the cap, cancellation, timeout, or network stops the request.
   */
  private async fetch(
    url: string,
    accept = "text/html,application/xhtml+xml,application/xml,text/xml,text/plain",
  ): Promise<Response> {
    this.signal?.throwIfAborted();
    if (this.calls >= this.requestLimit) throw new MatthewRequestLimitError();
    this.calls += 1;
    return await this.request(url, {
      redirect: "manual",
      signal: this.signal,
      headers: {
        "user-agent": "PocketTrashScraper/1.0 (+https://pocket-trash.app)",
        accept,
      },
    });
  }

  /** Resolves one origin's robots policy before any product request.
   * @param origin - Reviewed public source origin.
   * @returns Robots text; absent policies permit crawling and access denials forbid it.
   * @rejects When robots is temporarily unavailable or source limits stop the read.
   */
  private async robots(origin: string): Promise<string> {
    const cached = this.policies.get(origin);
    if (cached !== undefined) return cached;
    let url = `${origin}/robots.txt`;
    for (let redirect = 0; redirect <= 5; redirect += 1) {
      if (!isMatthewImageUrl(url)) return "User-agent: *\nDisallow: /";
      const response = await this.fetch(url);
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");
        await response.body?.cancel();
        if (!location) break;
        url = new URL(location, url).href;
        continue;
      }
      if (response.status === 429 || response.status >= 500) {
        await response.body?.cancel();
        throw Object.assign(new Error("Robots is temporarily unavailable."), {
          httpStatus: response.status,
          retryAfterMs:
            retryAfterMs(response.headers.get("retry-after")) ?? 60_000,
        });
      }
      const policy = response.ok
        ? await boundedText(response)
        : response.status === 404 || response.status === 410
          ? ""
          : "User-agent: *\nDisallow: /";
      if (!response.ok) await response.body?.cancel();
      this.policies.set(origin, policy);
      return policy;
    }
    throw new Error("Robots redirect limit reached.");
  }
}

/** Detects an explicit missing-page heading without confusing pen serial #404.
 * @param html - Successful HTTP response body.
 * @returns Whether the page identifies itself as a missing resource.
 */
export function isMatthewSoft404(html: string): boolean {
  return [
    ...html.matchAll(/<(?:h1|title)\b[^>]*>([\s\S]*?)<\/(?:h1|title)>/giu),
  ].some((match) =>
    /^(?:404\b|page\s+(?:not\s+found|unavailable)|sorry[,!]?\s+(?:this|we)|not\s+found\b)/iu.test(
      htmlToText(match[1]) ?? "",
    ),
  );
}

/** Applies Retry-After seconds or HTTP dates without shortening the server's delay.
 * @param value - Response header value.
 * @param now - Current UTC epoch milliseconds.
 * @returns Required delay in milliseconds, or undefined for an invalid header.
 */
export function retryAfterMs(
  value: string | null,
  now = Date.now(),
): number | undefined {
  if (value === null) return undefined;
  if (/^\d+$/u.test(value.trim())) {
    const delay = Number(value.trim()) * 1000;
    return Number.isSafeInteger(delay) ? delay : undefined;
  }
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : undefined;
}

/** One user-agent group's ordered robots rules. */
type RobotsGroup = {
  /** Case-insensitive user-agent names. */
  agents: string[];
  /** Ordered allow/disallow path patterns. */
  rules: {
    /** Robots path glob, optionally anchored with a trailing dollar sign. */
    value: string;
    /** Whether a match permits a request. */
    allow: boolean;
  }[];
};

/** Resolves the most specific user-agent group and longest matching path rule.
 * @param body - Public robots.txt content.
 * @param path - URL pathname and query string.
 * @returns Whether PocketTrashScraper may request the path.
 */
export function robotsAllows(body: string, path: string): boolean {
  const groups: RobotsGroup[] = [];
  let group: RobotsGroup = { agents: [], rules: [] };
  for (const line of body.split(/\r?\n/u)) {
    const [field, ...rest] = line.replace(/#.*$/u, "").split(":");
    const value = rest.join(":").trim();
    if (field?.trim().toLowerCase() === "user-agent") {
      if (group.rules.length) {
        groups.push(group);
        group = { agents: [], rules: [] };
      }
      group.agents.push(value.toLowerCase());
    } else if (
      group.agents.length &&
      /^(?:allow|disallow)$/iu.test(field?.trim() ?? "") &&
      value
    )
      group.rules.push({
        value,
        allow: field?.trim().toLowerCase() === "allow",
      });
  }
  groups.push(group);
  const scores = groups.map((entry) =>
    Math.max(
      -1,
      ...entry.agents.map((agent) =>
        agent === "*"
          ? 0
          : agent && "pockettrashscraper".startsWith(agent)
            ? agent.length
            : -1,
      ),
    ),
  );
  const best = Math.max(-1, ...scores);
  let matched = -1;
  let allowed = true;
  for (const [index, entry] of groups.entries()) {
    if (scores[index] !== best || best < 0) continue;
    for (const rule of entry.rules) {
      const expression = rule.value
        .replace(/[.+?^${}()|[\]\\]/gu, "\\$&")
        .replace(/\*/gu, ".*")
        .replace(/\\\$$/u, "$");
      if (!new RegExp(`^${expression}`, "u").test(path)) continue;
      const size = rule.value.replace(/\*/gu, "").length;
      if (size > matched || (size === matched && rule.allow)) {
        matched = size;
        allowed = rule.allow;
      }
    }
  }
  return allowed;
}

/** Reads at most two MiB and cancels oversized or incomplete source responses.
 * @param response - Public HTML/XML/robots response.
 * @returns Decoded UTF-8 source text.
 * @rejects When the byte limit, stream, or request timeout fails.
 */
async function boundedText(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 2 * 1024 * 1024)
        throw new Error("Matthew source response exceeds two MiB.");
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    await reader.cancel();
  }
}
