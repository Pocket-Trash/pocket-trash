import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

describe("maker phone check", () => {
  const database = new PGlite();

  beforeAll(async () => {
    await migrate(drizzle({ client: database }), {
      migrationsFolder: fileURLToPath(new URL("../drizzle/", import.meta.url)),
    });
  }, 60_000);

  afterAll(async () => {
    await database.close();
  });

  /**
   * Inserts a maker with a phone number.
   *
   * @param phone - The phone value as an SQL literal.
   * @returns Completion after the insert.
   * @rejects When the phone check rejects the row.
   */
  async function insertMaker(phone: string) {
    const slug = `maker-${Math.random().toString(36).slice(2)}`;
    await database.exec(
      `INSERT INTO makers (name, slug, phone) VALUES ('${slug}', '${slug}', ${phone})`,
    );
  }

  it("accepts no phone, and an E.164 number", async () => {
    await expect(insertMaker("NULL")).resolves.toBeUndefined();
    await expect(insertMaker("'+16045550142'")).resolves.toBeUndefined();
  });

  it.each([
    ["a number without +", "'16045550142'"],
    ["a country code starting with 0", "'+06045550142'"],
    ["fewer than 7 digits", "'+123456'"],
    ["more than 15 digits", "'+1234567890123456'"],
    ["spaces", "'+1 604 555 0142'"],
  ])("refuses %s", async (_, phone) => {
    await expect(insertMaker(phone)).rejects.toThrow("makers_phone_valid");
  });
});
