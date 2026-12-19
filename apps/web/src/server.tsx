import type { Register } from "@tanstack/react-router";
import { getSsrStatus } from "@tanstack/react-router/ssr/server";
import {
  createStartHandler,
  defaultStreamHandler,
  type RequestHandler,
} from "@tanstack/react-start/server";
import { serverEnv } from "@/env/server";
import { toMarkdownRequest } from "@/lib/agent-markdown/request";
import { markdownResponse, serveMarkdown } from "@/lib/agent-markdown/response";
import { handleLogIngestionRequest } from "@/lib/log-ingestion";
import { s } from "@/lib/services";

/** Default TanStack Start request handler. */
const fetch = createStartHandler(defaultStreamHandler);

/** Handler for agents, which renders Markdown where a page has it and HTML otherwise. */
const markdownFetch = createStartHandler(
  (context) =>
    markdownResponse({
      logger: s.logger,
      matches: context.router.state.matches,
      method: context.request.method,
      status: getSsrStatus(context.router),
    }) ?? defaultStreamHandler(context),
);

/** Server request entry point used by the deployment runtime. */
type ServerEntry = {
  /** Handles an incoming application request. */
  fetch: RequestHandler<Register>;
};

/** Application handlers for browsers and agents. */
type Handlers = ServerEntry & {
  /** Handles a signed-out agent request. */
  markdownFetch: RequestHandler<Register>;
};

/**
 * Wraps the application handler with the client-log ingestion endpoint.
 *
 * @param entry - Application request handlers.
 * @returns Server entry that intercepts log ingestion and agent requests before route dispatch.
 */
function createServerEntry(entry: Handlers): ServerEntry {
  return {
    /**
     * Dispatches client-log requests or delegates to TanStack Start.
     *
     * @param args - Request and TanStack server context arguments.
     * @returns Response from log ingestion or the application handler.
     * @rejects When log ingestion or application request handling fails.
     */
    async fetch(...args) {
      const [request] = args;
      try {
        if (
          request.method === "POST" &&
          new URL(request.url).pathname === "/api/v0/logs"
        ) {
          return await handleLogIngestionRequest({
            clientLogKey: serverEnv.LOG_PROXY_CLIENT_KEY,
            logger: s.logger,
            request,
          });
        }

        const agent = toMarkdownRequest(request);
        if (agent) {
          const [, ...rest] = args;
          return await serveMarkdown({
            agent,
            /**
             * Runs the Markdown handler with the original server context.
             *
             * @param cleaned - Signed-out request.
             * @returns Handler response.
             */
            fetch: async (cleaned) =>
              await entry.markdownFetch(cleaned, ...rest),
            logger: s.logger,
            url: request.url,
          });
        }

        const response = await entry.fetch(...args);
        // Copy, because redirect responses have read-only headers.
        const headers = new Headers(response.headers);
        headers.append("vary", "Accept, User-Agent");
        return new Response(response.body, {
          headers,
          status: response.status,
          statusText: response.statusText,
        });
      } finally {
        await s.logger.flush();
      }
    },
  };
}

export default createServerEntry({ fetch, markdownFetch });
