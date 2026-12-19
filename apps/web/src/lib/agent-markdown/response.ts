import { loggerMessages } from "@package/logger";
import {
  DEFAULT_LOCALE,
  formatTranslation,
  type TranslationKey,
} from "@pocket-trash/localizations";
import { markdownPages, type RouteId } from "./pages";
import { type MarkdownRequest, markdownLocation } from "./request";

/** Loaded route match as the router reports it. */
type Match = {
  /** Failure of an errored match. */
  error?: unknown;
  /** Data returned by the route loader. */
  loaderData?: unknown;
  /** Parsed path parameters. */
  params: Record<string, unknown>;
  /** Route ID from the route tree. */
  routeId: string;
  /** Parsed URL search values. */
  search?: unknown;
  /** Load state, such as `success`, `error` or `notFound`. */
  status: string;
};

/**
 * Builds a Markdown response.
 *
 * @param body - Markdown text.
 * @param status - HTTP status.
 * @param method - Request method; `HEAD` gets no body.
 * @returns Response.
 */
function markdown(body: string, status: number, method: string) {
  return new Response(method === "HEAD" ? null : body, {
    headers: { "content-type": "text/markdown; charset=utf-8" },
    status,
  });
}

/** Logger that records failed agent requests. */
type ErrorLogger = {
  /**
   * Logs one error.
   *
   * @param message - Logger message.
   * @param fields - Attributes and error.
   */
  error(message: string, fields: object): void;
};

/**
 * Formats a status page from its localized title and description.
 *
 * @param title - Title key.
 * @param description - Description key.
 * @returns Markdown text.
 */
function statusPage(title: TranslationKey, description: TranslationKey) {
  /**
   * Formats a key in the default locale.
   *
   * @param key - Translation key.
   * @returns English text.
   */
  const t = (key: TranslationKey) => formatTranslation(key, {}, DEFAULT_LOCALE);
  return `# ${t(title)}\n\n${t(description)}\n\n[${t("web.page.notFound.returnHome")}](/)\n`;
}

/**
 * Logs a failed agent request and builds its Markdown 500.
 *
 * @param logger - Logger for the failure.
 * @param route - Route ID or path that failed.
 * @param error - The failure.
 * @param method - Request method.
 * @returns Markdown 500 response.
 */
function failure(
  logger: ErrorLogger,
  route: string,
  error: unknown,
  method: string,
) {
  logger.error(loggerMessages.web.routeError, {
    attributes: { format: "markdown", route },
    error,
  });
  return markdown(
    statusPage("web.page.error.title", "web.page.error.description"),
    500,
    method,
  );
}

/**
 * Turns a loaded page into its Markdown response.
 *
 * @param input - Loaded router state.
 * @param input.logger - Logger for failed pages.
 * @param input.logger.error - Logs one error.
 * @param input.matches - Matched routes, outermost first.
 * @param input.method - Request method.
 * @param input.status - Status the router chose.
 * @returns The Markdown response, or `undefined` when the page has no Markdown.
 */
export function markdownResponse({
  logger,
  matches,
  method,
  status,
}: {
  /** Logger for failed pages. */
  logger: ErrorLogger;
  /** Matched routes, outermost first. */
  matches: readonly Match[];
  /** Request method. */
  method: string;
  /** Status the router chose. */
  status: number;
}) {
  const failed = matches.find((match) => match.status === "error");
  if (failed || status >= 500)
    return failure(logger, failed?.routeId ?? "unknown", failed?.error, method);
  const notFound = markdown(
    statusPage("web.page.notFound.title", "web.page.notFound.description"),
    404,
    method,
  );
  if (status === 404) return notFound;
  const page = matches.at(-1);
  const format = page && markdownPages[page.routeId as RouteId];
  if (!format) return undefined;
  const body = format(page);
  return body === undefined ? notFound : markdown(body, 200, method);
}

/**
 * Adds the headers every agent response gets, and keeps `.md` on redirects.
 *
 * @param response - Response for the agent.
 * @param request - What the agent asked for.
 * @param request.mdSuffix - Whether the agent used a `.md` address.
 * @param request.url - URL the agent requested.
 * @returns Response with agent headers.
 */
export function withAgentHeaders(
  response: Response,
  request: {
    /** Whether the agent used a `.md` address. */
    mdSuffix: boolean;
    /** URL the agent requested. */
    url: string;
  },
) {
  const headers = new Headers(response.headers);
  headers.set("cache-control", "private, no-store");
  headers.set("vary", "Accept, User-Agent");
  headers.set("x-robots-tag", "noindex");
  const location = headers.get("location");
  if (request.mdSuffix && location)
    headers.set("location", markdownLocation(location, request.url));
  return new Response(response.body, {
    headers,
    status: response.status,
    statusText: response.statusText,
  });
}

/**
 * Serves an agent request through the Markdown handler. Anything it throws
 * becomes a logged Markdown 500, and every response gets the agent headers.
 *
 * @param input - Agent request and handler.
 * @param input.agent - Cleaned agent request.
 * @param input.fetch - Markdown handler.
 * @param input.logger - Logger for failures.
 * @param input.url - URL the agent requested.
 * @returns Response for the agent.
 */
export async function serveMarkdown({
  agent,
  fetch,
  logger,
  url,
}: {
  /** Cleaned agent request. */
  agent: MarkdownRequest;
  /**
   * Markdown handler.
   *
   * @param request - Cleaned request.
   * @returns Handler response.
   */
  fetch: (request: Request) => Promise<Response>;
  /** Logger for failures. */
  logger: ErrorLogger;
  /** URL the agent requested. */
  url: string;
}) {
  let response: Response;
  try {
    response = await fetch(agent.request);
  } catch (error) {
    response = failure(
      logger,
      new URL(agent.request.url).pathname,
      error,
      agent.request.method,
    );
  }
  return withAgentHeaders(response, { mdSuffix: agent.mdSuffix, url });
}
