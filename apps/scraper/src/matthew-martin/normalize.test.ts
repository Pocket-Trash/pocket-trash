import { describe, expect, it } from "vitest";
import { normalizeMatthewPage } from "./normalize.js";

/** Creates a public Squarespace-like product document without evaluating scripts.
 * @param name - Observed product title.
 * @param description - Source description.
 * @returns Frozen product HTML.
 */
function page(name: string, description: string) {
  return `<h1>${name}</h1><script type="application/ld+json">${JSON.stringify({ "@type": "Product", name, description, image: ["https://images.squarespace-cdn.com/content/example.jpg"] })}</script><div data-item-id="5d700aab4e26b8000133e3f0"></div>`;
}

describe("Matthew Martin content normalization", () => {
  it("reads #354 from content instead of the reused #304 URL", () => {
    const item = normalizeMatthewPage({
      html: page(
        "OG1 #354 Titanium / PEEK — Fountain",
        "Titanium body. PEEK body. International cartridge/converter.",
      ),
      url: "https://www.matthewmartinmakes.com/shop/p/og1-304-z3ffm-ezys9",
      archived: false,
    });
    expect(item?.serialNumber).toBe(354);
    expect(item?.family).toBe("og1");
    expect(item?.sourceId).toBe("5d700aab4e26b8000133e3f0");
    expect(item?.cartridgeConverterLength).toBe("short-and-long");
  });

  it("recognizes the live Squarespace layout even when SEO metadata uses the site title", () => {
    const html = `<title>Titanium Fountain Pens</title>
      <script>Static.SQUARESPACE_CONTEXT = {"item":{"title":"OG1 #354 - PEEK, Titanium","id":"6af4c3278557ad022a8105a9","recordType":11},"product":{"productType":1}};</script>
      <script type="application/ld+json">{"@type":"Product","name":"Titanium Fountain Pens","description":"PEEK with titanium accents. Fine FPR #6 Nib, Schmidt K5 Converter.","image":"https://static1.squarespace.com/metadata-photo.jpg"}</script>
      <h1 class="product-title">OG1 #354 - PEEK, Titanium</h1>
      <div class="product-description hidden-down-md"><p>PEEK with titanium accents</p><p>Satin body / grooved grip</p><p>PEEK cap threads</p><p>Fine FPR #6 Nib, Schmidt K5 Converter</p></div>
      <img class="product-gallery-thumbnails-item-image" data-src="https://images.squarespace-cdn.com/content/354U.jpg">
      <img class="product-gallery-image" data-image="https://images.squarespace-cdn.com/content/354U.jpg?format=1500w">
      <img class="product-gallery-image" data-image="https://images.squarespace-cdn.com/content/354C.jpg">`;
    const item = normalizeMatthewPage({
      html,
      url: "https://www.matthewmartinmakes.com/shop/p/og1-304-z3ffm-ezys9",
      archived: false,
    });
    expect(item).toMatchObject({
      family: "og1",
      serialNumber: 354,
      sourceId: "6af4c3278557ad022a8105a9",
      title: "OG1 #354 - PEEK, Titanium",
      connectorFamily: "international",
      cartridgeConverterLength: "short-and-long",
      finishes: ["satin"],
      patterns: ["grooved"],
    });
    expect(item?.images.map((image) => image.sourceUrl)).toEqual([
      "https://images.squarespace-cdn.com/content/354U.jpg",
      "https://images.squarespace-cdn.com/content/354C.jpg",
    ]);
  });

  it("separates bronze anodized color from bronze body material", () => {
    const item = normalizeMatthewPage({
      html: page(
        "OG1 #2 Titanium Bronze Anodized Fountain",
        "Titanium body. Nib with cartridge converter.",
      ),
      url: "https://www.matthewmartinmakes.com/shop/p/og1-2",
      archived: false,
    });
    expect(item?.materials).toEqual(["titanium"]);
    expect(item?.colors).toEqual(["bronze"]);
  });

  it("uses unambiguous historical family content when the listing title omits the model", () => {
    const input = {
      html: page(
        "#37 Bronze - Dimple Texture - Fountain",
        "This is an OG1 fountain pen. Bronze body.",
      ),
      url: "http://www.mcmpens.com/theshop/og1-template-l3edw",
      archived: true,
    };
    expect(normalizeMatthewPage(input)).toMatchObject({
      family: "og1",
      serialNumber: 37,
      materials: ["bronze"],
      patterns: ["dimple"],
    });
    expect(
      normalizeMatthewPage({
        ...input,
        html: page("#37 Bronze - Fountain", "An OG1 or OG2 fountain pen."),
      }),
    ).toBeNull();
    expect(
      normalizeMatthewPage({
        ...input,
        html: page("#37 Bronze - Fountain", "A fountain pen."),
      }),
    ).toBeNull();
  });

  it("reports unsupported appearance phrases from descriptions without inventing options", () => {
    const item = normalizeMatthewPage({
      html: page(
        "OG1 #354 Titanium Fountain",
        "Smooth body / squared finials. Hammered surface. Blue anodized finish. Body diameter: 0.5 inches. Schmidt K5 converter.",
      ),
      url: "https://www.matthewmartinmakes.com/shop/p/og1-354",
      archived: false,
    });
    expect(item?.unmappedTerms).toEqual([
      "Smooth body / squared finials",
      "Hammered surface",
    ]);
    expect(item?.patterns).toEqual([]);
    expect(item?.colors).toEqual(["blue"]);
    expect(item?.finishes).toEqual(["anodized"]);
  });

  it("excludes ballpoints and click pens despite an OG1 URL", () => {
    for (const title of [
      "OG1 #26 Bronze / Copper — Ballpoint",
      "375 Click Pen",
    ]) {
      expect(
        normalizeMatthewPage({
          html: page(title, "A machined pen."),
          url: "https://www.matthewmartinmakes.com/shop/p/og1-26",
          archived: false,
        }),
      ).toBeNull();
    }
  });

  it("keeps accessory-only PEEK out of body materials and preserves ambiguous designations", () => {
    const item = normalizeMatthewPage({
      html: page(
        "OG1 #15 Titanium / Damascus — Fountain",
        "PEEK cap threads. No ballpoint compatibility. Schmidt K5 converter.",
      ),
      url: "http://www.mcmpens.com/theshop/og1-template",
      archived: true,
    });
    expect(item?.materials).toEqual(["titanium"]);
    expect(item?.unmappedTerms).toContain("Damascus");
    expect(item?.verification).toBe("archived");
    expect(item?.images).toHaveLength(1);
  });

  it("keeps serial numbers out of family identity and does not infer connector fit without evidence", () => {
    const item = normalizeMatthewPage({
      html: page(
        "OG3 #363 — Fountain",
        "Titanium body with a Bock 380 section.",
      ),
      url: "https://www.matthewmartinmakes.com/shop/p/random-suffix",
      archived: false,
    });
    expect(item?.family).toBe("og3");
    expect(item?.connectorFamily).toBeNull();
    expect(item?.cartridgeConverterLength).toBeNull();
    expect(item?.materials).toEqual(["titanium"]);
  });

  it("does not mistake a soft 404 or generic storefront for a product", () => {
    expect(
      normalizeMatthewPage({
        html: "<h1>Page not found</h1><nav>OG1 Fountain pens</nav>",
        url: "https://www.matthewmartinmakes.com/shop/p/og1-250",
        archived: false,
      }),
    ).toBeNull();
    expect(
      normalizeMatthewPage({
        html: "<title>Matthew Martin Makes</title><nav>OG1 Fountain pens</nav>",
        url: "https://www.matthewmartinmakes.com/shop/p/og1-250",
        archived: false,
      }),
    ).toBeNull();
  });
});
