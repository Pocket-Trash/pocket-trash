import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "@package/database";
import { schema } from "@package/database";
import { createLogger } from "@package/logger";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDbServices } from "../index.js";

describe("maker logos", () => {
  const client = new PGlite();
  const db = drizzle({ client, relations: schema.relations });
  const service = createDbServices(
    db as unknown as Database,
    createLogger({ app: "api", environment: "test" }),
  ).catalog;
  const actor = { clerkId: "maker-admin", role: "admin" } as const;

  beforeAll(async () => {
    await migrate(drizzle({ client }), {
      migrationsFolder: fileURLToPath(
        new URL("../../../../database/drizzle", import.meta.url),
      ),
    });
  }, 30_000);

  afterAll(async () => {
    await client.close();
  });

  /**
   * Inserts one image for a maker.
   *
   * @param makerId - Owning maker.
   * @param name - File name, also used for the path and hash.
   * @param kind - Gallery or a logo kind; logos are 180 by 64 pixels.
   * @param deleted - Whether the image is already deleted.
   * @returns The new image id.
   * @rejects When the insert fails.
   */
  async function insertImage(
    makerId: number,
    name: string,
    kind: "gallery" | "logo_light" | "logo_dark",
    deleted = false,
  ) {
    const [image] = await db
      .insert(schema.makerImage)
      .values({
        contentType: "image/png",
        fileName: name,
        kind,
        makerId,
        objectPath: `images/makers/${makerId}/${name}`,
        position: 0,
        sha256: name.charCodeAt(0).toString(16).repeat(32),
        size: 10,
        url: `https://cdn.test/${name}`,
        ...(kind === "gallery" ? {} : { height: 64, width: 180 }),
        ...(deleted
          ? { deletedAt: new Date(), deletedByRole: "admin" as const }
          : {}),
      })
      .returning({ id: schema.makerImage.id });
    if (!image) throw new Error("Image was not created.");
    return image.id;
  }

  it("keeps logos out of the gallery and returns them by theme", async () => {
    const maker = await service.createMaker({
      actor,
      name: "Logo Works",
      rootUrl: null,
    });
    await insertImage(maker.id, "light.png", "logo_light");
    await insertImage(maker.id, "gallery.png", "gallery");

    const detail = await service.getPublicMakerDetail(maker.slug);
    expect(detail?.images.map(({ fileName }) => fileName)).toEqual([
      "gallery.png",
    ]);
    expect(detail?.logo).toEqual({
      dark: null,
      light: {
        height: 64,
        objectPath: `images/makers/${maker.id}/light.png`,
        url: "https://cdn.test/light.png",
        width: 180,
      },
    });
    const listed = await service.listPublicMakers();
    expect(
      listed.find(({ id }) => id === maker.id)?.images.map((i) => i.fileName),
    ).toEqual(["gallery.png"]);
  });

  it("restoring a logo retires the current logo of its theme", async () => {
    const maker = await service.createMaker({
      actor,
      name: "Restored Logo Works",
      rootUrl: null,
    });
    const old = await insertImage(maker.id, "old.png", "logo_dark", true);
    const current = await insertImage(maker.id, "new.png", "logo_dark");

    await service.restoreImage({ actor, imageId: old, targetType: "maker" });

    const rows = await db
      .select({
        deletedAt: schema.makerImage.deletedAt,
        id: schema.makerImage.id,
      })
      .from(schema.makerImage)
      .where(eq(schema.makerImage.makerId, maker.id));
    expect(rows.find(({ id }) => id === old)?.deletedAt).toBeNull();
    expect(rows.find(({ id }) => id === current)?.deletedAt).not.toBeNull();
    const deletions = await db
      .select({ after: schema.auditEvent.afterState })
      .from(schema.auditEvent)
      .where(eq(schema.auditEvent.action, "products.maker_image.deleted"));
    expect(deletions).toEqual([{ after: { deleted: true, imageId: current } }]);
  });
});
