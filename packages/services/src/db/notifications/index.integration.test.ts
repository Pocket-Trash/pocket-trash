import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "@package/database";
import { schema } from "@package/database";
import { createNoopLogger } from "@package/logger";
import { drizzle } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDbServices } from "../index.js";
import { notificationPageSize } from "./index.js";

/** Disposable database for the current test. */
let client: PGlite;
/** Notification service bound to {@link client}. */
let service: ReturnType<typeof createDbServices>["notifications"];

beforeEach(async () => {
  client = new PGlite();
  await migratePglite(drizzle({ client }), {
    migrationsFolder: fileURLToPath(
      new URL("../../../../database/drizzle", import.meta.url),
    ),
  });
  const db = drizzle({ client, relations: schema.relations });
  await db
    .insert(schema.user)
    .values([{ clerkId: "user_a" }, { clerkId: "user_b" }]);
  service = createDbServices(
    db as unknown as Database,
    createNoopLogger({ app: "test", environment: "test" }),
  ).notifications;
});

afterEach(async () => {
  await client.close();
});

describe("user notifications", () => {
  it("sends once per send ID and user, skipping unknown accounts", async () => {
    const input = {
      message: "Hello **there**",
      recipientClerkIds: ["user_a", "user_b", "missing"],
      sendId: "welcome",
      title: " Welcome ",
    };

    expect(await service.send(input)).toBe(2);
    expect(await service.send(input)).toBe(0);
    expect(await service.countUnreadForClerkId("user_a")).toBe(1);
    expect((await service.listForClerkId("user_a", 1)).items).toEqual([
      expect.objectContaining({
        message: "Hello **there**",
        read: false,
        title: "Welcome",
      }),
    ]);
  });

  it("rejects blank or oversized text before writing", async () => {
    await expect(
      service.send({
        message: "Body",
        recipientClerkIds: ["user_a"],
        sendId: "blank",
        title: "   ",
      }),
    ).rejects.toThrow();
    await expect(
      service.send({
        message: "x".repeat(5001),
        recipientClerkIds: ["user_a"],
        sendId: "long",
        title: "Title",
      }),
    ).rejects.toThrow();
    expect(await service.countUnreadForClerkId("user_a")).toBe(0);
  });

  it("lists newest first a page at a time and marks only the owner's rows read", async () => {
    for (let index = 0; index <= notificationPageSize; index++)
      await service.send({
        message: `Message ${index}`,
        recipientClerkIds: ["user_a", "user_b"],
        sendId: `send-${index}`,
        title: `Title ${index}`,
      });

    const first = await service.listForClerkId("user_a", 1);
    const second = await service.listForClerkId("user_a", 2);
    expect(first.pageCount).toBe(2);
    expect(first.items).toHaveLength(notificationPageSize);
    expect(first.items[0]?.title).toBe(`Title ${notificationPageSize}`);
    expect(second.items.map((item) => item.title)).toEqual(["Title 0"]);
    expect(await service.listForClerkId("user_a", 3)).toMatchObject({
      items: [],
      page: 3,
    });

    const otherIds = (await service.listForClerkId("user_b", 1)).items.map(
      (item) => item.id,
    );
    expect(
      await service.markReadForClerkId("user_a", [
        ...first.items.map((item) => item.id),
        ...otherIds,
      ]),
    ).toBe(1);
    expect(await service.countUnreadForClerkId("user_b")).toBe(
      notificationPageSize + 1,
    );
    expect((await service.listForClerkId("user_a", 1)).items[0]?.read).toBe(
      true,
    );
  });

  it("claims each unread notification for one toast, ever", async () => {
    for (const sendId of ["one", "two"])
      await service.send({
        message: "Body",
        recipientClerkIds: ["user_a", "user_b"],
        sendId,
        title: `Title ${sendId}`,
      });

    const [first, second] = await Promise.all([
      service.claimToastsForClerkId("user_a"),
      service.claimToastsForClerkId("user_a"),
    ]);
    const claimed = [first, second].sort((a, b) => b.count - a.count);
    expect(claimed[0]).toMatchObject({
      count: 2,
      latest: { title: "Title two" },
    });
    expect(claimed[1]).toEqual({ count: 0, latest: null });
    expect(await service.claimToastsForClerkId("user_a")).toEqual({
      count: 0,
      latest: null,
    });
    expect(await service.claimToastsForClerkId("user_b")).toMatchObject({
      count: 2,
    });
  });

  it("never toasts a notification that was read first", async () => {
    await service.send({
      message: "Body",
      recipientClerkIds: ["user_a"],
      sendId: "read-first",
      title: "Read first",
    });
    const [item] = (await service.listForClerkId("user_a", 1)).items;
    await service.markReadForClerkId("user_a", [item?.id ?? 0]);
    expect(await service.claimToastsForClerkId("user_a")).toEqual({
      count: 0,
      latest: null,
    });
    expect(await service.claimToastsForClerkId("missing")).toEqual({
      count: 0,
      latest: null,
    });
  });

  it("returns empty results for accounts that do not exist yet", async () => {
    expect(await service.countUnreadForClerkId("missing")).toBe(0);
    expect(await service.markReadForClerkId("missing", [1])).toBe(0);
    expect(await service.listForClerkId("missing", 1)).toEqual({
      items: [],
      page: 1,
      pageCount: 1,
    });
  });
});
