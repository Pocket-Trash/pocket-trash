import { describe, expect, it } from "vitest";
import {
  maxNotificationRecipients,
  parseStaffNotificationRequest,
} from "./admin-notifications";

/** A valid send used as the base for each case. */
const valid = {
  audience: { clerkIds: ["user_a", "user_a", "user_b"], type: "users" },
  message: "Body",
  sendId: "11111111-1111-4111-8111-111111111111",
  title: "Title",
};

describe("staff notification request validation", () => {
  it("accepts chosen users without duplicates, or everyone", () => {
    expect(parseStaffNotificationRequest(valid).audience).toEqual({
      clerkIds: ["user_a", "user_b"],
      type: "users",
    });
    expect(
      parseStaffNotificationRequest({
        ...valid,
        audience: { clerkIds: ["ignored"], type: "everyone" },
      }).audience,
    ).toEqual({ type: "everyone" });
  });

  it("rejects bad send IDs, text, and recipient lists", () => {
    for (const input of [
      { ...valid, sendId: "retry-1" },
      { ...valid, title: 5 },
      { ...valid, audience: { clerkIds: [], type: "users" } },
      { ...valid, audience: { clerkIds: [""], type: "users" } },
      { ...valid, audience: { type: "admins" } },
      {
        ...valid,
        audience: {
          clerkIds: Array.from(
            { length: maxNotificationRecipients + 1 },
            (_, i) => `user_${i}`,
          ),
          type: "users",
        },
      },
      null,
    ])
      expect(() => parseStaffNotificationRequest(input)).toThrow();
  });
});
