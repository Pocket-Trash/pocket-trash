import { describe, expect, it } from "vitest";
import { markdownLocation, toMarkdownRequest } from "./request";

/**
 * Builds a request to the web app.
 *
 * @param path - Path and query.
 * @param init - Request options.
 * @returns Request.
 */
function request(path: string, init: RequestInit = {}) {
  return new Request(`https://pocket-trash.test${path}`, init);
}

describe("toMarkdownRequest", () => {
  it.each([
    "Claude-User",
    "Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)",
    "Claude-User (claude-code/2.1.0; +https://support.anthropic.com/)",
    "claude-code/2.1.0",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)",
    "Mozilla/5.0 Google-Jetski-Antigravity",
    "grok-agent/1.0",
  ])("serves Markdown to %s", (userAgent) => {
    expect(
      toMarkdownRequest(
        request("/privacy", {
          headers: { accept: "text/html", "user-agent": userAgent },
        }),
      ),
    ).not.toBeNull();
  });

  it.each([
    "Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
    "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)",
    "Mozilla/5.0 (compatible; PerplexityBot/1.0)",
    "Claude-User-Agent-Browser/1.0",
    "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0 Safari/537.36",
    "grok-agent",
  ])("keeps HTML for %s", (userAgent) => {
    expect(
      toMarkdownRequest(
        request("/privacy", {
          headers: { accept: "text/html", "user-agent": userAgent },
        }),
      ),
    ).toBeNull();
  });

  it.each([
    ["text/markdown", true],
    ["text/markdown, text/html", true],
    ["text/html;q=0.9, text/markdown", true],
    ["text/x-markdown", true],
    ["text/markdown;q=0.5, text/html", false],
    ["text/markdown;q=0", false],
    ["text/*", false],
    ["*/*", false],
    ["text/html", false],
  ])("ranks Accept %s", (accept, markdown) => {
    expect(
      toMarkdownRequest(request("/privacy", { headers: { accept } })) !== null,
    ).toBe(markdown);
  });

  it("lets an explicit Markdown rejection win over the User-Agent", () => {
    expect(
      toMarkdownRequest(
        request("/privacy", {
          headers: {
            accept: "text/markdown;q=0",
            "user-agent": "claude-code/2.1.0",
          },
        }),
      ),
    ).toBeNull();
  });

  it("maps .md addresses to their page", () => {
    expect(
      new URL(toMarkdownRequest(request("/privacy.md"))?.request.url ?? "")
        .pathname,
    ).toBe("/privacy");
    expect(
      new URL(toMarkdownRequest(request("/index.md"))?.request.url ?? "")
        .pathname,
    ).toBe("/");
    expect(toMarkdownRequest(request("/privacy.md"))?.mdSuffix).toBe(true);
  });

  it("gives pages under a profile a .md address", () => {
    expect(
      toMarkdownRequest(request("/users/roy/trends.md"))?.request.url,
    ).toBe("https://pocket-trash.test/users/roy/trends");
  });

  it("gives user profiles no .md address", () => {
    expect(toMarkdownRequest(request("/users/roy.md"))).toBeNull();
    expect(
      toMarkdownRequest(
        request("/users/roy.md", { headers: { accept: "text/markdown" } }),
      )?.request.url,
    ).toBe("https://pocket-trash.test/users/roy.md");
  });

  it.each([
    ["POST", "/privacy", {}],
    ["GET", "/api/v0/search", {}],
    ["GET", "/_serverFn/abc", {}],
    ["GET", "/privacy", { "x-tsr-serverfn": "true" }],
  ])("leaves %s %s alone", (method, path, headers) => {
    expect(
      toMarkdownRequest(
        request(path, {
          headers: { accept: "text/markdown", ...headers },
          method,
        }),
      ),
    ).toBeNull();
  });

  it("serves HEAD requests", () => {
    expect(
      toMarkdownRequest(
        request("/privacy", {
          headers: { accept: "text/markdown" },
          method: "HEAD",
        }),
      )?.request.method,
    ).toBe("HEAD");
  });

  it("signs the request out and asks for any content type", () => {
    const cleaned = toMarkdownRequest(
      request("/privacy.md?__clerk_db_jwt=dev&__clerk_handshake=x&page=2", {
        headers: {
          accept: "text/markdown",
          authorization: "Bearer token",
          cookie: "__session=abc; __client_uat=1",
          "sec-fetch-dest": "document",
          "user-agent": "claude-code/2.1.0",
        },
      }),
    )?.request;
    expect(cleaned?.url).toBe("https://pocket-trash.test/privacy?page=2");
    expect(cleaned?.headers.get("accept")).toBe("*/*");
    expect(cleaned?.headers.has("authorization")).toBe(false);
    expect(cleaned?.headers.has("cookie")).toBe(false);
    expect(cleaned?.headers.has("sec-fetch-dest")).toBe(false);
    expect(cleaned?.headers.get("user-agent")).toBe("claude-code/2.1.0");
  });
});

describe("markdownLocation", () => {
  it.each([
    ["/help", "/help.md"],
    ["/", "/index.md"],
    ["/changelog?page=2", "/changelog.md?page=2"],
    ["https://pocket-trash.test/terms-of-service", "/terms-of-service.md"],
    ["/users/roy", "/users/roy"],
    ["/users/roy/trends", "/users/roy/trends.md"],
    [
      "https://accounts.example.test/sign-in",
      "https://accounts.example.test/sign-in",
    ],
  ])("keeps .md on a redirect to %s", (location, expected) => {
    expect(markdownLocation(location, "https://pocket-trash.test/old.md")).toBe(
      expected,
    );
  });
});
