import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "@package/database";
import { schema } from "@package/database";
import { createLogger } from "@package/logger";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MakerLink } from "../../maker-links.js";
import { createDbServices } from "../index.js";

/** Links in the order an admin entered them. */
const links: MakerLink[] = [
  { kind: "website", label: "Spring store", url: "https://shop.example" },
  { kind: "instagram", label: null, url: "https://instagram.com/linked" },
  { kind: "youtube", label: "Videos", url: "https://youtube.com/@linked" },
];

describe("maker link persistence", () => {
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

  it("saves links in order and returns them publicly", async () => {
    const created = await service.createMaker({
      actor,
      links,
      name: "Linked Works",
      rootUrl: "https://linked.example",
    });
    expect(created.links).toEqual(links);

    const detail = await service.getPublicMakerDetail(created.slug);
    expect(detail?.links).toEqual(links);
  });

  it("replaces the whole list on update and keeps it when omitted", async () => {
    const created = await service.createMaker({
      actor,
      links,
      name: "Reordered Works",
      rootUrl: null,
    });
    const reordered = [links[2], links[0]] as MakerLink[];
    const updated = await service.updateMaker({
      actor,
      description: null,
      links: reordered,
      makerId: created.id,
      name: "Reordered Works",
      rootUrl: null,
    });
    expect(updated.links).toEqual(reordered);

    const renamed = await service.updateMaker({
      actor,
      description: null,
      makerId: created.id,
      name: "Renamed Works",
      rootUrl: null,
    });
    expect(renamed.links).toEqual(reordered);
  });

  it("refuses an invalid list and saves nothing", async () => {
    await expect(
      service.createMaker({
        actor,
        links: [
          { kind: "instagram", label: null, url: "https://youtube.com/x" },
        ],
        name: "Broken Links",
        rootUrl: null,
      }),
    ).rejects.toThrow("web.admin.makers.linkHostMismatch");
    const makers = await service.listMakers();
    expect(makers.some(({ name }) => name === "Broken Links")).toBe(false);
  });
});
