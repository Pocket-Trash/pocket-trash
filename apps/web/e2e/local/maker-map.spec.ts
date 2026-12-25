import { devices, expect, test } from "playwright/test";

test.use({ ...devices["Pixel 7"] });

test("on touch, the first tap shows the card and the second opens the maker", async ({
  page,
}) => {
  await page.goto("/makers/map");
  await page.locator("html[data-hydrated='true']").waitFor();

  const pin = page.getByRole("link", { name: /^Grimsmo, Stoney Creek/u });
  await pin.tap();
  await expect(page.locator(".maker-map-card")).toContainText("Pen, Slider");
  await expect(page).toHaveURL(/\/makers\/map$/u);

  await pin.tap();
  await expect(page).toHaveURL(/\/makers\/grimsmo/u);
});
