import { expect, test } from "./auth";

test("browsers still get HTML", async ({ page }) => {
  const response = await page.goto("/privacy");

  expect(response?.headers()["content-type"]).toContain("text/html");
  expect(response?.headers().vary).toContain("Accept, User-Agent");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("agents get Markdown at the same address and at .md", async ({
  request,
}) => {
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

test("agents get a Markdown 404 for a missing page", async ({ request }) => {
  const response = await request.get("/help/no-such-topic.md");

  expect(response.status()).toBe(404);
  expect(response.headers()["content-type"]).toBe(
    "text/markdown; charset=utf-8",
  );
});
