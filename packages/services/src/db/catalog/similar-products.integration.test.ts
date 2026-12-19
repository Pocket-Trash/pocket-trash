import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "@package/database";
import { schema } from "@package/database";
import { createLogger } from "@package/logger";
import { drizzle } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import { createDbServices } from "../index.js";

describe("similar product checks", () => {
  it("finds visible same-maker products by name words and counts recent creations", async () => {
    const client = new PGlite();
    const db = drizzle({ client, relations: schema.relations });
    try {
      await migratePglite(drizzle({ client }), {
        migrationsFolder: fileURLToPath(
          new URL("../../../../database/drizzle", import.meta.url),
        ),
      });
      const [maker, otherMaker] = await db
        .insert(schema.maker)
        .values([
          { name: "Maker", slug: "maker" },
          { name: "Other", slug: "other" },
        ])
        .returning({ id: schema.maker.id });
      const [spinner, slider] = await db
        .insert(schema.productType)
        .values([
          { name: "Spinner", slug: "spinner" },
          { name: "Slider", slug: "slider" },
        ])
        .returning({ id: schema.productType.id });
      if (!maker || !otherMaker || !spinner || !slider)
        throw new Error("Fixtures were not created.");
      await db
        .insert(schema.user)
        .values([{ clerkId: "viewer" }, { clerkId: "someone" }]);
      /**
       * Builds an approved product row for the default maker and type.
       *
       * @param name - Product name.
       * @param slug - Product slug.
       * @param extra - Columns to override.
       * @returns Product insert values.
       */
      const product = (
        name: string,
        slug: string,
        extra: Partial<typeof schema.product.$inferInsert> = {},
      ) => ({
        approvalStatus: "approved" as const,
        makerId: maker.id,
        name,
        ownerClerkId: "someone",
        productTypeId: spinner.id,
        slug,
        ...extra,
      });
      await db.insert(schema.product).values([
        product("Blue Orbit Spinner", "blue-orbit-spinner"),
        product("Orbit", "orbit"),
        product("Red Comet", "red-comet"),
        product("Blue Orbit Mini", "blue-orbit-mini", {
          makerId: otherMaker.id,
        }),
        product("Blue Orbit Slider", "blue-orbit-slider", {
          productTypeId: slider.id,
        }),
        product("Blue Orbit Secret", "blue-orbit-secret", {
          approvalStatus: "pending",
        }),
        product("Blue Orbit Draft", "blue-orbit-draft", {
          approvalStatus: "pending",
          ownerClerkId: "viewer",
        }),
      ]);
      const catalog = createDbServices(
        db as unknown as Database,
        createLogger({ app: "api", environment: "test" }),
      ).catalog;
      const viewer = { clerkId: "viewer", role: "user" as const };

      const similar = await catalog.findSimilarProducts({
        makerId: maker.id,
        name: "blue orbit",
        productTypeSlug: "spinner",
        viewer,
      });
      // Others' pending products, other makers, and other types stay out.
      expect(similar.map(({ slug }) => slug)).toEqual([
        "blue-orbit-draft",
        "blue-orbit-spinner",
        "orbit",
      ]);
      const draft = similar[0];
      if (!draft) throw new Error("Draft was not found.");
      expect(
        (
          await catalog.findSimilarProducts({
            exceptProductId: draft.id,
            makerId: maker.id,
            name: "Blue Orbit",
            productTypeSlug: "spinner",
            viewer,
          })
        ).map(({ slug }) => slug),
      ).toEqual(["blue-orbit-spinner", "orbit"]);
      /**
       * Lists the slugs similar to a proposed spinner name.
       *
       * @param name - Proposed name.
       * @returns Matching slugs, best first.
       */
      const slugs = async (name: string) =>
        (
          await catalog.findSimilarProducts({
            makerId: maker.id,
            name,
            productTypeSlug: "spinner",
            viewer,
          })
        ).map(({ slug }) => slug);
      // Half the words is enough, whichever half matches.
      expect(await slugs("Blue Comet")).toEqual([
        "blue-orbit-draft",
        "blue-orbit-spinner",
        "red-comet",
      ]);
      // An extra word still finds the base name.
      expect(await slugs("Blue Orbit Titanium")).toEqual([
        "blue-orbit-draft",
        "blue-orbit-spinner",
      ]);
      expect(
        await catalog.findSimilarProducts({
          makerId: maker.id,
          name: "!!",
          productTypeSlug: "spinner",
          viewer,
        }),
      ).toEqual([]);

      expect(
        await catalog.countProductsCreatedSince("viewer", new Date(0)),
      ).toBe(1);
      expect(
        await catalog.countProductsCreatedSince(
          "viewer",
          new Date(Date.now() + 60_000),
        ),
      ).toBe(0);
    } finally {
      await client.close();
    }
  });
});
