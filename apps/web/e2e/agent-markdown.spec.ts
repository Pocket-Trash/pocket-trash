import { expect, test } from "./auth";

test("browsers still get HTML", async ({ page }) => {
  const response = await page.goto("/privacy");

  expect(response?.headers()["content-type"]).toContain("text/html");
  expect(response?.headers().vary).toContain("Accept, User-Agent");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("agents get Markdown at the same address and at .md", async ({ page }) => {
  // page.request carries the Vercel preview bypass cookie.
  const { request } = page;
  for (const response of [
    await request.get("/privacy", { headers: { accept: "text/markdown" } }),
    await request.get("/privacy.md"),
    await request.get("/privacy", {
      headers: { "user-agent": "claude-code/2.1.0" },
    }),
  ]) {
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe(
      "text/markdown; charset=utf-8",
    );
    expect(response.headers()["cache-control"]).toBe("private, no-store");
    expect(response.headers()["x-robots-tag"]).toBe("noindex");
    expect(await response.text()).toMatch(/^# Privacy/u);
  }
});

test("agents get a Markdown 404 for a missing page", async ({ page }) => {
  const { request } = page;
  const response = await request.get("/help/no-such-topic.md");

  expect(response.status()).toBe(404);
  expect(response.headers()["content-type"]).toBe(
    "text/markdown; charset=utf-8",
  );
});

test("agents that send browser headers still get Markdown without a sign-in redirect", async ({
  page,
}) => {
  // page.request carries the Vercel preview bypass cookie.
  const { request } = page;
  const response = await request.get("/privacy", {
    headers: {
      accept: "text/html,application/xhtml+xml",
      "sec-fetch-dest": "document",
      "user-agent":
        "Mozilla/5.0 (compatible; Claude-User/1.0; +Claude-User@anthropic.com)",
    },
    maxRedirects: 0,
  });

  expect(response.status()).toBe(200);
  expect(await response.text()).toMatch(/^# Privacy/u);
});

test("agent redirects keep .md and the agent headers", async ({ page }) => {
  const { request } = page;
  const response = await request.get("/user/account.md", { maxRedirects: 0 });

  expect(response.status()).toBeGreaterThanOrEqual(300);
  expect(response.status()).toBeLessThan(400);
  expect(response.headers().location).toMatch(/\/sign-in\.md$/u);
  expect(response.headers()["cache-control"]).toBe("private, no-store");
});

test("agents get trends as Markdown, and an unknown profile's trends as a 404", async ({
  page,
}) => {
  const { request } = page;
  const trends = await request.get("/trends.md?range=30-days");

  expect(trends.status()).toBe(200);
  const body = await trends.text();
  expect(body).toMatch(/^# Trends\n/u);
  expect(body).toContain("Time range: 30 days");

  const missing = await request.get("/users/no-such-collector-e2e/trends.md");
  expect(missing.status()).toBe(404);
  expect(missing.headers()["content-type"]).toBe(
    "text/markdown; charset=utf-8",
  );
});
