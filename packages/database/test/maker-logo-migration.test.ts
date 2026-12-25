import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

describe("maker logo checks", () => {
  const database = new PGlite();
  let makerId = 0;

  beforeAll(async () => {
    await migrate(drizzle({ client: database }), {
      migrationsFolder: fileURLToPath(new URL("../drizzle/", import.meta.url)),
    });
    const result = await database.query<{
      /** New maker id. */
      id: number;
    }>(
      "INSERT INTO makers (name, slug) VALUES ('Logoed', 'logoed') RETURNING id",
    );
    makerId = Number(result.rows[0]?.id);
  }, 60_000);

  afterAll(async () => {
    await database.close();
  });

  /**
   * Inserts one image for the test maker.
   *
   * @param image - Column values as SQL literals; defaults fill the rest.
   * @returns Completion after the insert.
   * @rejects When a database check rejects the row.
   */
  async function insertImage(image: Record<string, string>) {
    const sha = Math.random().toString(16).slice(2).padEnd(64, "0");
    const values = {
      content_type: "'image/png'",
      file_name: "'logo.png'",
      maker_id: String(makerId),
      object_path: `'makers/${sha}'`,
      position: "0",
      sha256: `'${sha}'`,
      size: "10",
      url: `'https://cdn.example/${sha}'`,
      ...image,
    };
    await database.exec(
      `INSERT INTO maker_image (${Object.keys(values).join(", ")}) VALUES (${Object.values(values).join(", ")})`,
    );
  }

  /**
   * Builds the SQL values of a 180 by 64 logo.
   *
   * @param kind - Logo kind.
   * @returns Column values for a sized logo of that kind.
   */
  const logo = (kind: string) => ({
    height: "64",
    kind: `'${kind}'`,
    width: "180",
  });

  it("keeps gallery images as before and accepts one logo of each kind", async () => {
    await expect(insertImage({})).resolves.toBeUndefined();
    await expect(insertImage({})).resolves.toBeUndefined();
    await expect(insertImage(logo("logo_light"))).resolves.toBeUndefined();
    await expect(insertImage(logo("logo_dark"))).resolves.toBeUndefined();
    const { rows } = await database.query<{
      /** Image kind. */
      kind: string;
    }>("SELECT kind FROM maker_image ORDER BY id LIMIT 1");
    expect(rows[0]?.kind).toBe("gallery");
  });

  it("refuses a second active logo of one kind, but not a deleted one", async () => {
    await expect(insertImage(logo("logo_light"))).rejects.toThrow(
      "maker_image_one_logo_idx",
    );
    await expect(
      insertImage({
        ...logo("logo_light"),
        deleted_at: "now()",
        deleted_by_role: "'admin'",
      }),
    ).resolves.toBeUndefined();
  });

  it.each([
    ["an unknown kind", { kind: "'banner'" }],
    ["a logo without a size", { kind: "'logo_dark'" }],
    ["a logo with no width", { ...logo("logo_dark"), width: "0" }],
  ])("refuses %s", async (_, image) => {
    await expect(insertImage(image)).rejects.toThrow("maker_image_kind_valid");
  });

  it("takes a maker's search image from its gallery, never a logo", async () => {
    const created = await database.query<{
      /** New maker id. */
      id: number;
    }>(
      "INSERT INTO makers (name, slug) VALUES ('Searched', 'searched') RETURNING id",
    );
    const searchedId = Number(created.rows[0]?.id);
    /**
     * Reads the maker's image in the search source view.
     *
     * @returns The image URL, or `null` when none.
     */
    const searchImage = async () =>
      (
        await database.query<{
          /** Search result image. */
          image_url: string | null;
        }>(
          `SELECT image_url FROM public_search_source_documents WHERE kind = 'maker' AND source_id = ${searchedId}`,
        )
      ).rows[0]?.image_url;
    await database.exec(
      `INSERT INTO maker_image (content_type, file_name, maker_id, object_path, position, sha256, size, url, kind, width, height)
       VALUES ('image/png', 'logo.png', ${searchedId}, 'makers/logo', 0, '${"b".repeat(64)}', 10, 'https://cdn.example/logo', 'logo_dark', 180, 64)`,
    );
    expect(await searchImage()).toBeNull();
    await database.exec(
      `INSERT INTO maker_image (content_type, file_name, maker_id, object_path, position, sha256, size, url)
       VALUES ('image/png', 'shop.png', ${searchedId}, 'makers/shop', 1, '${"c".repeat(64)}', 10, 'https://cdn.example/shop')`,
    );
    expect(await searchImage()).toBe("https://cdn.example/shop");
  });
});
