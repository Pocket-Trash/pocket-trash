import { devices, expect, type Page, test } from "playwright/test";

/** The map around Grimsmo at full zoom. */
const grimsmo = "/makers/map?lat=43.22&lng=-79.76&z=8";

/**
 * Opens the map with a fake clock, so settle delays run only when told.
 *
 * @param page - The page.
 * @returns The history length after loading.
 */
async function openWithClock(page: Page) {
  await page.clock.install();
  await page.goto(grimsmo);
  await page.locator("html[data-hydrated='true']").waitFor();
  await page.locator(".maker-map-surface").hover();
  return page.evaluate(() => history.length);
}

test("a wheel replaces the URL view once it settles, without adding history", async ({
  page,
}) => {
  const length = await openWithClock(page);
  await page.mouse.wheel(0, 200);
  await page.clock.runFor(500);
  await expect(page).toHaveURL(/[?&]z=7\.6(?:&|$)/u);
  expect(await page.evaluate(() => history.length)).toBe(length);
});

test("Back returns to the view the user left for a maker", async ({ page }) => {
  await openWithClock(page);
  await page.mouse.wheel(0, 200);
  // The wheel has settled, but its 300 ms URL delay hasn't passed.
  await page.clock.runFor(200);
  await expect(page).toHaveURL(/[?&]z=8(?:&|$)/u);
  await page.getByRole("link", { name: /^Grimsmo, Stoney Creek/u }).click();
  await expect(page).toHaveURL(/\/makers\/grimsmo/u);
  await page.goBack();
  await expect(page).toHaveURL(/[?&]z=7\.6(?:&|$)/u);
});

test("arrow keys pan the map and the URL follows", async ({ page }) => {
  await openWithClock(page);
  await page.getByRole("button", { name: "Zoom out" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.clock.runFor(500);
  await expect(page).not.toHaveURL(/[?&]lng=-79\.76(?:&|$)/u);
  await expect(page).toHaveURL(/[?&]lat=43\.22(?:&|$)/u);
});

test.describe("on touch", () => {
  // A describe block can't switch browsers, so take the phone's other settings.
  const { deviceScaleFactor, hasTouch, isMobile, userAgent, viewport } =
    devices["Pixel 7"];
  test.use({ deviceScaleFactor, hasTouch, isMobile, userAgent, viewport });

  test("the first tap shows the card and the second opens the maker", async ({
    page,
  }) => {
    await page.goto(grimsmo);
    await page.locator("html[data-hydrated='true']").waitFor();

    const pin = page.getByRole("link", { name: /^Grimsmo, Stoney Creek/u });
    await pin.tap();
    await expect(page.locator(".maker-map-card")).toContainText("Pen, Slider");
    await expect(page).toHaveURL(/\/makers\/map\?/u);

    await pin.tap();
    await expect(page).toHaveURL(/\/makers\/grimsmo/u);
  });
});
