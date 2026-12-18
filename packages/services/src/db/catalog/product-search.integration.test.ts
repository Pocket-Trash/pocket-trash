import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "@package/database";
import { schema } from "@package/database";
import { createNoopLogger } from "@package/logger";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbServices } from "../index.js";

describe("product search", () => {
  const client = new PGlite();
  const db = drizzle({
    client,
    relations: schema.relations,
  }) as unknown as Database;
  const services = createDbServices(
    db,
    createNoopLogger({ app: "test", environment: "test" }),
  );
  const viewer = { clerkId: "search-viewer", role: "user" as const };

  beforeAll(async () => {
    await migrate(drizzle({ client }), {
      migrationsFolder: fileURLToPath(
        new URL("../../../../database/drizzle/", import.meta.url),
      ),
    });
    await client.exec(`
      INSERT INTO users (clerk_id, username) VALUES
        ('search-viewer', 'Viewer'), ('search-stranger', 'Stranger');
      INSERT INTO makers (name, slug) VALUES ('Autmog', 'autmog');
      INSERT INTO product_types (name, slug) VALUES
        ('Spinner', 'spinner'), ('Spinner Button', 'spinner-button');
      INSERT INTO product (product_type_id, maker_id, name, slug, approval_status, is_private, owner_clerk_id)
      SELECT pt.id, m.id, v.name, v.slug, v.status, v.private, v.owner
      FROM (VALUES
        ('spinner', 'Orbit', 'orbit', 'approved', false, NULL),
        ('spinner', 'Orbit Mini', 'orbit-mini', 'approved', false, NULL),
        ('spinner-button', 'Orbit Button', 'orbit-button', 'approved', false, NULL),
        ('spinner', '36', '36', 'pending', false, 'search-viewer'),
        ('spinner', 'Orbit Secret', 'orbit-secret', 'approved', true, 'search-viewer'),
        ('spinner', 'Orbit Shared', 'orbit-shared', 'approved', false, 'search-viewer'),
        ('spinner', 'Orbit Hidden', 'orbit-hidden', 'approved', true, 'search-stranger'),
        ('spinner', 'Orbit Draft', 'orbit-draft', 'pending', false, 'search-stranger')
      ) AS v(type, name, slug, status, private, owner)
      JOIN product_types pt ON pt.slug = v.type
      CROSS JOIN makers m;
      INSERT INTO catalog_terminology_concept
        (namespace, key, canonical_label_key, canonical_label_fallback, normalized_canonical_label)
      VALUES ('product-type', 'spinner', 'productType.spinner', 'Spinner', 'spinner');
      INSERT INTO catalog_terminology_alias (canonical_namespace, concept_id, label, normalized_value)
      SELECT 'product-type', id, 'Whirligig', 'whirligig'
      FROM catalog_terminology_concept WHERE key = 'spinner';
      INSERT INTO product_alias (product_id, label, normalized_value)
      SELECT id, 'Comet', 'comet' FROM product WHERE slug = 'orbit-secret';
      INSERT INTO product (product_type_id, maker_id, name, slug, approval_status, is_private)
      SELECT pt.id, m.id, 'Paged ' || n, 'paged-' || n, 'approved', false
      FROM generate_series(1, 25) n
      JOIN product_types pt ON pt.slug = 'spinner-button'
      CROSS JOIN makers m;
    `);
  }, 60_000);

  afterAll(async () => {
    await client.close();
  });

  it("finds public products and the viewer's own, ranked, once each", async () => {
    const result = await services.catalog.searchProducts({
      query: "orbit",
      viewer,
    });
    const names = result.items.map((product) => product.name);
    expect(names[0]).toBe("Orbit");
    expect(names.slice(1).sort()).toEqual([
      "Orbit Button",
      "Orbit Mini",
      "Orbit Secret",
      "Orbit Shared",
    ]);
    expect(result.total).toBe(5);
  });

  it("finds the viewer's pending product by maker and name", async () => {
    const result = await services.catalog.searchProducts({
      query: "autmog 36",
      viewer,
    });
    expect(result.items.map((product) => product.name)).toEqual(["36"]);
  });

  it("never returns another user's private or pending product", async () => {
    const result = await services.catalog.searchProducts({
      query: "orbit",
      viewer: { clerkId: "search-stranger", role: "user" },
    });
    const names = result.items.map((product) => product.name);
    expect(names).toContain("Orbit Hidden");
    expect(names).toContain("Orbit Draft");
    expect(names).not.toContain("Orbit Secret");
    await expect(
      services.catalog.searchProducts({
        query: "autmog 36",
        viewer: { clerkId: "search-stranger", role: "user" },
      }),
    ).resolves.toMatchObject({ items: [], total: 0 });
  });

  it("filters by product type", async () => {
    const result = await services.catalog.searchProducts({
      productTypeSlug: "spinner-button",
      query: "orbit",
      viewer,
    });
    expect(result.items.map((product) => product.name)).toEqual([
      "Orbit Button",
    ]);
    expect(result.total).toBe(1);
  });

  it("finds the viewer's private product by alias within a type", async () => {
    const result = await services.catalog.searchProducts({
      productTypeSlug: "spinner",
      query: "comet",
      viewer,
    });
    expect(result.items.map((product) => product.name)).toEqual([
      "Orbit Secret",
    ]);
  });

  it("finds the viewer's pending product by a product type alias", async () => {
    const result = await services.catalog.searchProducts({
      query: "whirligig 36",
      viewer,
    });
    expect(result.items.map((product) => product.name)).toEqual(["36"]);
  });

  it("keeps the total on a page past the end", async () => {
    await expect(
      services.catalog.searchProducts({ page: 3, query: "paged", viewer }),
    ).resolves.toMatchObject({ items: [], page: 3, total: 25 });
  });

  it("pages without repeats", async () => {
    const first = await services.catalog.searchProducts({
      query: "paged",
      viewer,
    });
    const second = await services.catalog.searchProducts({
      page: 2,
      query: "paged",
      viewer,
    });
    const ids = [...first.items, ...second.items].map((product) => product.id);
    expect(first.items).toHaveLength(20);
    expect(second.items).toHaveLength(5);
    expect(new Set(ids).size).toBe(25);
    expect(second.total).toBe(25);
  });

  it("matches nothing for a one-character query", async () => {
    await expect(
      services.catalog.searchProducts({ query: "o", viewer }),
    ).resolves.toMatchObject({ items: [], total: 0 });
  });
});
