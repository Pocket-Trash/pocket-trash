import { expect, test, waitForHydration } from "./auth";

test.use({ trace: "off" });

test("the maker map lists seeded makers, searches places and links back from a maker", async ({
  page,
}) => {
  const response = await page.goto("/makers/map");
  // The flag isn't seeded; an admin turns it on per environment.
  test.skip(response?.status() === 404, "The maker-map flag is off here.");
  await waitForHydration(page);

  await expect(
    page.getByRole("heading", { level: 1, name: "Maker map" }),
  ).toBeVisible();
  const list = page.locator("#maker-map-list");
  await expect(list.getByRole("link", { name: "Autmog" })).toBeVisible();
  await expect(list.getByRole("link", { name: "Magnus" })).toBeVisible();

  await page.getByRole("searchbox").fill("Vancouver");
  await expect(page).toHaveURL(/[?&]q=Vancouver(?:&|$)/u);
  await expect(list.getByRole("link", { name: "Magnus" })).toHaveCount(0);
  await list.getByRole("link", { name: "Autmog" }).click();

  await expect(page).toHaveURL(/\/makers\/autmog$/u);
  await page.getByRole("link", { name: "View on map" }).click();
  await expect(page).toHaveURL(/\/makers\/map\?lat=49\.26&lng=-123\.11&z=8$/u);
});
