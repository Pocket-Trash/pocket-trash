import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

describe("maker link checks", () => {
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
      "INSERT INTO makers (name, slug) VALUES ('Linked', 'linked') RETURNING id",
    );
    makerId = Number(result.rows[0]?.id);
  }, 60_000);

  afterAll(async () => {
    await database.close();
  });

  /**
   * Inserts one link for the test maker.
   *
   * @param link - Column values as SQL literals; defaults fill the rest.
   * @returns Completion after the insert.
   * @rejects When a database check rejects the row.
   */
  async function insertLink(link: Record<string, string>) {
    const values = {
      kind: "'website'",
      maker_id: String(makerId),
      position: "0",
      url: `'https://a.example/${Math.random()}'`,
      ...link,
    };
    await database.exec(
      `INSERT INTO maker_link (${Object.keys(values).join(", ")}) VALUES (${Object.values(values).join(", ")})`,
    );
  }

  it("accepts a link with and without a name", async () => {
    await expect(insertLink({})).resolves.toBeUndefined();
    await expect(
      insertLink({ kind: "'instagram'", label: "'Seconds'" }),
    ).resolves.toBeUndefined();
  });

  it.each([
    ["an unknown kind", { kind: "'myspace'" }, "maker_link_kind_valid"],
    ["plain http", { url: "'http://a.example'" }, "maker_link_url_valid"],
    [
      "a URL over 2048 characters",
      { url: `'https://a.example/${"a".repeat(2048)}'` },
      "maker_link_url_valid",
    ],
    [
      "an untrimmed URL",
      { url: "' https://a.example'" },
      "maker_link_url_valid",
    ],
    ["an empty name", { label: "''" }, "maker_link_label_valid"],
    ["an untrimmed name", { label: "' Shop'" }, "maker_link_label_valid"],
    [
      "a name over 80 characters",
      { label: `'${"a".repeat(81)}'` },
      "maker_link_label_valid",
    ],
    ["a negative position", { position: "-1" }, "maker_link_position_valid"],
  ])("refuses %s", async (_, link, constraint) => {
    await expect(insertLink(link)).rejects.toThrow(constraint);
  });

  it("refuses the same URL twice on one maker", async () => {
    await insertLink({ url: "'https://twice.example'" });
    await expect(
      insertLink({ position: "1", url: "'https://twice.example'" }),
    ).rejects.toThrow("maker_link_maker_url_unique");
  });

  it("deletes a maker's links with the maker", async () => {
    await database.exec(`DELETE FROM makers WHERE id = ${makerId}`);
    const { rows } = await database.query("SELECT 1 FROM maker_link");
    expect(rows).toHaveLength(0);
  });
});
