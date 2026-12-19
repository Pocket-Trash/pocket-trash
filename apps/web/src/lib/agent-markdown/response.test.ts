import { loggerMessages } from "@package/logger";
import { describe, expect, it, vi } from "vitest";
import { getHelpDocuments } from "@/lib/help-content";
import { markdownResponse, serveMarkdown, withAgentHeaders } from "./response";

/** Logger stub that records errors. */
const logger = { error: vi.fn() };

/**
 * Builds a loaded match.
 *
 * @param routeId - Route ID.
 * @param extra - Match fields to override.
 * @returns Match.
 */
function match(routeId: string, extra: object = {}) {
  return {
    loaderData: undefined,
    params: {},
    routeId,
    status: "success",
    ...extra,
  };
}

describe("markdownResponse", () => {
  it("formats the deepest matched page", async () => {
    const response = markdownResponse({
      logger,
      matches: [match("__root__"), match("/privacy")],
      method: "GET",
      status: 200,
    });
    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(await response?.text()).toMatch(/^# Privacy/u);
  });

  it("formats every help topic", async () => {
    for (const document of getHelpDocuments("en-US")) {
      const response = markdownResponse({
        logger,
        matches: [
          match("__root__"),
          match("/help/$slug", { loaderData: document.slug }),
        ],
        method: "GET",
        status: 200,
      });
      expect(await response?.text()).toContain(`# ${document.metadata.title}`);
    }
  });

  it("leaves pages without Markdown to the HTML renderer", () => {
    expect(
      markdownResponse({
        logger,
        matches: [match("__root__"), match("/admin/")],
        method: "GET",
        status: 200,
      }),
    ).toBeUndefined();
  });

  it("answers a missing page with a Markdown 404", async () => {
    const response = markdownResponse({
      logger,
      matches: [match("__root__", { status: "notFound" })],
      method: "GET",
      status: 404,
    });
    expect(response?.status).toBe(404);
    expect(await response?.text()).toMatch(/^# /u);
  });

  it("logs a failed page and answers with a Markdown 500", async () => {
    logger.error.mockClear();
    const response = markdownResponse({
      logger,
      matches: [
        match("__root__"),
        match("/privacy", { error: new Error("x"), status: "error" }),
      ],
      method: "GET",
      status: 500,
    });
    expect(response?.status).toBe(500);
    expect(await response?.text()).toMatch(/^# /u);
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      loggerMessages.web.routeError,
      expect.objectContaining({
        attributes: { format: "markdown", route: "/privacy" },
      }),
    );
  });

  it("sends no body for HEAD", async () => {
    const response = markdownResponse({
      logger,
      matches: [match("__root__"), match("/privacy")],
      method: "HEAD",
      status: 200,
    });
    expect(response?.status).toBe(200);
    expect(await response?.text()).toBe("");
  });
});

describe("withAgentHeaders", () => {
  it("keeps agents out of shared caches and search indexes", () => {
    const response = withAgentHeaders(new Response("# Hi"), {
      mdSuffix: false,
      url: "https://pocket-trash.test/privacy",
    });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toBe("Accept, User-Agent");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
  });

  it("keeps .md on a redirect when the agent used it", () => {
    const response = withAgentHeaders(
      new Response(null, { headers: { location: "/help" }, status: 307 }),
      { mdSuffix: true, url: "https://pocket-trash.test/help/old.md" },
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/help.md");
  });

  it("leaves the redirect alone without .md", () => {
    const response = withAgentHeaders(
      new Response(null, { headers: { location: "/help" }, status: 307 }),
      { mdSuffix: false, url: "https://pocket-trash.test/help/old" },
    );
    expect(response.headers.get("location")).toBe("/help");
  });
});

describe("serveMarkdown", () => {
  const agent = {
    mdSuffix: true,
    request: new Request("https://pocket-trash.test/privacy"),
  };

  it("logs a thrown failure and answers with a Markdown 500 and agent headers", async () => {
    logger.error.mockClear();
    const response = await serveMarkdown({
      agent,
      /**
       * Fails like a formatter that throws.
       *
       * @returns Never resolves.
       * @rejects Always, with a formatter error.
       */
      fetch: () => Promise.reject(new Error("formatter failed")),
      logger,
      url: "https://pocket-trash.test/privacy.md",
    });
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.text()).toMatch(/^# /u);
    expect(logger.error).toHaveBeenCalledExactlyOnceWith(
      loggerMessages.web.routeError,
      expect.objectContaining({
        attributes: { format: "markdown", route: "/privacy" },
      }),
    );
  });

  it("sends the cleaned request and keeps .md on its redirect", async () => {
    const fetch = vi.fn(
      async () =>
        new Response(null, {
          headers: { location: "/changelog" },
          status: 307,
        }),
    );
    const response = await serveMarkdown({
      agent,
      fetch,
      logger,
      url: "https://pocket-trash.test/changelog.md?page=1",
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(agent.request);
    expect(response.headers.get("location")).toBe("/changelog.md");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
  });
});
