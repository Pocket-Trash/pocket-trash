import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "@package/database";
import { schema } from "@package/database";
import { createNoopLogger } from "@package/logger";
import { markdownToHtml } from "@package/markdown";
import { formatTranslation } from "@pocket-trash/localizations";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import type { Actor } from "../../authorization.js";
import { createDbServices } from "../index.js";
import { escapeMarkdown } from "./index.js";

describe("escapeMarkdown", () => {
  it("puts each typed line in its own paragraph and drops indentation", () => {
    expect(escapeMarkdown("a.b\nc\n\n    d")).toBe("a\\.b\n\nc\n\nd");
  });

  it("renders exactly as typed through the shared Markdown renderer", () => {
    const html = markdownToHtml(
      `Reason: ${escapeMarkdown(
        "Fix **photo** <b>x</b> [l](u) _i_ `c`\n===\nSee https://example.com/help.\n\n    1. indented",
      )}`,
    );
    expect(html).not.toMatch(/<h1|<strong|<em|<b>|<pre|<code|<ol|<li/u);
    expect(html).not.toContain("\\");
    expect(html).toContain(
      "<p>Reason: Fix **photo** &#x3C;b>x&#x3C;/b> [l](u) _i_ `c`</p>",
    );
    expect(html).toContain("<p>===</p>");
    expect(html).toContain('<a href="https://example.com/help" ');
    expect(html).toContain("<p>1. indented</p>");
  });
});

describe("approval notifications", () => {
  it("notifies the owner in the decision transaction, in the owner's language, with the reason escaped", async () => {
    const client = new PGlite();
    try {
      await migrate(drizzle({ client }), {
        migrationsFolder: fileURLToPath(
          new URL("../../../../database/drizzle", import.meta.url),
        ),
      });
      const db = drizzle({
        client,
        relations: schema.relations,
      }) as unknown as Database;
      const services = createDbServices(
        db,
        createNoopLogger({ app: "test", environment: "test" }),
      );
      const [owner, staff, spanish] = await db
        .insert(schema.user)
        .values([
          { clerkId: "notify-owner", username: "Owner" },
          { clerkId: "notify-staff", username: "Staff" },
          { clerkId: "notify-spanish", username: "Spanish" },
        ])
        .returning();
      const [maker] = await db
        .insert(schema.maker)
        .values({ name: "Maker", slug: "maker" })
        .returning();
      const [productType] = await db
        .insert(schema.productType)
        .values({ name: "Spinner", slug: "spinner" })
        .returning();
      if (!owner || !staff || !spanish || !maker || !productType)
        throw new Error("Fixtures missing.");
      await db
        .insert(schema.userSettings)
        .values({ locale: "es-MX", userId: spanish.id });
      /**
       * Adds a spinner product.
       *
       * @param slug - Product slug, also used in its name.
       * @param ownerClerkId - Owner, or `null` for none.
       * @returns The product row.
       * @rejects When the insert fails.
       */
      const product = async (slug: string, ownerClerkId: string | null) => {
        const [row] = await db
          .insert(schema.product)
          .values({
            makerId: maker.id,
            name: `Spin *${slug}*`,
            ownerClerkId,
            productTypeId: productType.id,
            slug,
          })
          .returning();
        if (!row) throw new Error("Product missing.");
        await db.insert(schema.productDetailSpinner).values({ id: row.id });
        return row;
      };
      const editor: Actor = { clerkId: staff.clerkId, role: "editor" };
      /**
       * Lists a user's notifications, oldest first.
       *
       * @param userId - Recipient user ID.
       * @returns The user's notification rows.
       */
      const inbox = async (userId: number) =>
        await db
          .select()
          .from(schema.userNotification)
          .where(eq(schema.userNotification.userId, userId))
          .orderBy(schema.userNotification.id);

      // Product: approve, reverse, reject each notify the owner with the reason as typed.
      const owned = await product("owned", owner.clerkId);
      const reason = "Fix the **photo** [here](https://x.test)";
      for (const [action, status, key] of [
        ["approve", "approved", "approved"],
        ["reverse", "pending", "pending"],
        ["reject", "rejected", "rejected"],
      ] as const) {
        await expect(
          services.catalog.decideProductApproval({
            action,
            actor: editor,
            productId: owned.id,
            reason: ` ${reason} `,
          }),
        ).resolves.toEqual({
          approvalStatus: status,
          notifiedClerkId: owner.clerkId,
        });
        expect((await inbox(owner.id)).at(-1)).toMatchObject({
          message: formatTranslation(
            `web.notifications.approval.product.${key}.message`,
            {
              name: escapeMarkdown("Spin *owned*"),
              reason: escapeMarkdown(reason),
            },
            "en-US",
          ),
          title: formatTranslation(
            `web.notifications.approval.product.${key}.title`,
            {},
            "en-US",
          ),
        });
      }
      expect(await inbox(owner.id)).toHaveLength(3);

      // The owner's saved language picks the text.
      const spanishProduct = await product("spanish", spanish.clerkId);
      await services.catalog.decideProductApproval({
        action: "approve",
        actor: editor,
        productId: spanishProduct.id,
        reason: "Listo",
      });
      expect((await inbox(spanish.id)).at(-1)?.title).toBe(
        formatTranslation(
          "web.notifications.approval.product.approved.title",
          {},
          "es-MX",
        ),
      );

      // No owner, or staff deciding on their own product: nothing is sent.
      const ownerless = await product("ownerless", null);
      await expect(
        services.catalog.decideProductApproval({
          action: "approve",
          actor: editor,
          productId: ownerless.id,
          reason: "Ownerless",
        }),
      ).resolves.toEqual({ approvalStatus: "approved", notifiedClerkId: null });
      const selfOwned = await product("self", staff.clerkId);
      await expect(
        services.catalog.decideProductApproval({
          action: "approve",
          actor: editor,
          productId: selfOwned.id,
          reason: "Mine",
        }),
      ).resolves.toEqual({ approvalStatus: "approved", notifiedClerkId: null });
      expect(await inbox(staff.id)).toHaveLength(0);

      // Collection item: named by its display name, or else its product's name.
      const [collection] = await db
        .insert(schema.userCollection)
        .values({ name: "Mine", normalizedName: "mine", ownerId: owner.id })
        .returning();
      if (!collection) throw new Error("Collection missing.");
      const [plain, named] = await db
        .insert(schema.collectionItem)
        .values([
          { collectionId: collection.id, ownerId: owner.id },
          {
            collectionId: collection.id,
            displayName: "My <spinner>",
            ownerId: owner.id,
          },
        ])
        .returning();
      if (!plain || !named) throw new Error("Items missing.");
      await db.insert(schema.collectionDetailSpinner).values([
        { id: plain.id, productSpinnerId: owned.id },
        { id: named.id, productSpinnerId: owned.id },
      ]);
      for (const [item, name] of [
        [plain, "Spin *owned*"],
        [named, "My <spinner>"],
      ] as const) {
        await expect(
          services.collections.decideItemApproval({
            action: "reject",
            actor: editor,
            collectionItemId: item.id,
            reason: "Blurry",
          }),
        ).resolves.toEqual({
          approvalStatus: "rejected",
          notifiedClerkId: owner.clerkId,
        });
        expect((await inbox(owner.id)).at(-1)).toMatchObject({
          message: formatTranslation(
            "web.notifications.approval.collectionItem.rejected.message",
            { name: escapeMarkdown(name), reason: "Blurry" },
            "en-US",
          ),
          title: formatTranslation(
            "web.notifications.approval.collectionItem.rejected.title",
            {},
            "en-US",
          ),
        });
      }

      // A failed notification insert rolls the decision back.
      await client.exec(`CREATE FUNCTION fail_notification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'notification unavailable'; END; $$;
        CREATE TRIGGER fail_notification BEFORE INSERT ON user_notifications FOR EACH ROW EXECUTE FUNCTION fail_notification();`);
      await expect(
        services.catalog.decideProductApproval({
          action: "reverse",
          actor: editor,
          productId: owned.id,
          reason: "Rolled back",
        }),
      ).rejects.toThrow();
      const [after] = await db
        .select({ approvalStatus: schema.product.approvalStatus })
        .from(schema.product)
        .where(eq(schema.product.id, owned.id));
      expect(after?.approvalStatus).toBe("rejected");
    } finally {
      await client.close();
    }
  }, 60_000);
});
