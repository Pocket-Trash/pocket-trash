import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Database } from "@package/database";
import { schema } from "@package/database";
import { createNoopLogger } from "@package/logger";
import { formatTranslation } from "@pocket-trash/localizations";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import { createDbServices } from "../index.js";
import { escapeMarkdown } from "../notifications/index.js";

/** Staff member acting on feedback. */
const admin = { clerkId: "feedback-admin", role: "admin" } as const;

describe("feedback notifications", () => {
  it("notifies the submitter of each outcome once, in their language, inside the action's transaction", async () => {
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
      const feedback = createDbServices(
        db,
        createNoopLogger({ app: "test", environment: "test" }),
      ).feedback;
      const [submitter, spanish] = await db
        .insert(schema.user)
        .values([
          { clerkId: "submitter", username: "Submitter" },
          { clerkId: "spanish", username: "Spanish" },
          { clerkId: admin.clerkId, username: "Admin" },
        ])
        .returning();
      if (!submitter || !spanish) throw new Error("Users missing.");
      await db
        .insert(schema.userSettings)
        .values({ locale: "es-MX", userId: spanish.id });
      /**
       * Submits categorized feedback.
       *
       * @param title - Feedback title.
       * @param submitterClerkId - Submitter.
       * @returns The created feedback.
       * @rejects When the submission fails.
       */
      const submit = async (title: string, submitterClerkId = "submitter") =>
        await feedback.submit({
          category: "feature",
          description: "Details.",
          submitterClerkId,
          title,
        });
      /**
       * Lists a user's notifications, oldest first.
       *
       * @param userId - Recipient user ID.
       * @returns The notification rows.
       * @rejects When the read fails.
       */
      const inbox = async (userId: number) =>
        await db
          .select()
          .from(schema.userNotification)
          .where(eq(schema.userNotification.userId, userId))
          .orderBy(schema.userNotification.id);
      /**
       * Builds the expected en-US text for one outcome.
       *
       * @param outcome - Feedback outcome.
       * @param title - Submitter's own feedback title.
       * @returns Expected title and message.
       */
      const text = (
        outcome: "approved" | "completed" | "denied" | "merged",
        title: string,
      ) => ({
        message: formatTranslation(
          `web.notifications.feedback.${outcome}.message`,
          { title: escapeMarkdown(title) },
          "en-US",
        ),
        title: formatTranslation(
          `web.notifications.feedback.${outcome}.title`,
          {},
          "en-US",
        ),
      });

      // Approve, then a Linear completion: each notifies once.
      const approved = await submit("Saved *searches*");
      await expect(
        feedback.approve({ actor: admin, feedbackId: approved.id }),
      ).resolves.toEqual({ notifiedClerkId: "submitter" });
      expect((await inbox(submitter.id)).at(-1)).toMatchObject(
        text("approved", "Saved *searches*"),
      );
      const entityUuid = "22222222-2222-4222-8222-222222222222";
      await feedback.reserveLinearPlan(approved.id, entityUuid);
      await feedback.completeLinearPlan(approved.id, entityUuid);
      const completion = {
        action: "update" as const,
        entityType: "issue" as const,
        entityUuid,
        occurredAt: new Date("2026-12-18T12:00:00Z"),
        stateType: "completed",
      };
      await expect(feedback.syncLinearStatus(completion)).resolves.toEqual({
        notifiedClerkId: "submitter",
        result: "updated",
      });
      // The same completion again (webhook retry), and the manual sync's later view of it.
      await expect(feedback.syncLinearStatus(completion)).resolves.toEqual({
        notifiedClerkId: null,
        result: "ignored",
      });
      await expect(
        feedback.syncLinearStatus({
          ...completion,
          action: "sync",
          occurredAt: new Date("2026-12-18T12:05:00Z"),
        }),
      ).resolves.toEqual({ notifiedClerkId: null, result: "ignored" });
      // Reopened, then completed again: still one completion notification.
      await feedback.syncLinearStatus({
        ...completion,
        occurredAt: new Date("2026-12-18T12:10:00Z"),
        stateType: "started",
      });
      await expect(
        feedback.syncLinearStatus({
          ...completion,
          occurredAt: new Date("2026-12-18T12:15:00Z"),
        }),
      ).resolves.toEqual({ notifiedClerkId: null, result: "updated" });
      expect((await inbox(submitter.id)).at(-1)).toMatchObject(
        text("completed", "Saved *searches*"),
      );
      expect(await inbox(submitter.id)).toHaveLength(2);

      // Deny and merge explain the outcome with only the submitter's own title.
      const denied = await submit("Dark mode");
      await expect(
        feedback.deny({ actor: admin, feedbackId: denied.id }),
      ).resolves.toEqual({ notifiedClerkId: "submitter" });
      expect((await inbox(submitter.id)).at(-1)).toMatchObject(
        text("denied", "Dark mode"),
      );
      const target = await submit("Other person's idea", "someone-else");
      await feedback.approve({ actor: admin, feedbackId: target.id });
      const merged = await submit("Same idea");
      await expect(
        feedback.mergePending({
          actor: admin,
          feedbackId: merged.id,
          targetId: target.id,
        }),
      ).resolves.toEqual({ notifiedClerkId: "submitter" });
      const mergedNotice = (await inbox(submitter.id)).at(-1);
      expect(mergedNotice).toMatchObject(text("merged", "Same idea"));
      expect(mergedNotice?.message).not.toContain("Other person");

      // The submitter's saved language picks the text.
      const spanishFeedback = await submit("Modo oscuro", "spanish");
      await feedback.approve({ actor: admin, feedbackId: spanishFeedback.id });
      expect((await inbox(spanish.id)).at(-1)?.title).toBe(
        formatTranslation(
          "web.notifications.feedback.approved.title",
          {},
          "es-MX",
        ),
      );

      // Staff acting on their own feedback: nothing is sent.
      const own = await submit("Staff idea", admin.clerkId);
      await expect(
        feedback.approve({ actor: admin, feedbackId: own.id }),
      ).resolves.toEqual({ notifiedClerkId: null });

      // A failed notification insert rolls the action back.
      const rolledBack = await submit("Rolled back");
      await client.exec(`CREATE FUNCTION fail_notification() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'notification unavailable'; END; $$;
        CREATE TRIGGER fail_notification BEFORE INSERT ON user_notifications FOR EACH ROW EXECUTE FUNCTION fail_notification();`);
      await expect(
        feedback.approve({ actor: admin, feedbackId: rolledBack.id }),
      ).rejects.toThrow();
      const [after] = await db
        .select({ status: schema.feedback.status })
        .from(schema.feedback)
        .where(eq(schema.feedback.id, rolledBack.id));
      expect(after?.status).toBe("pending");
    } finally {
      await client.close();
    }
  }, 60_000);
});
