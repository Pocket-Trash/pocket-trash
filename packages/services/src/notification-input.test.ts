import { describe, expect, it } from "vitest";
import { notificationReadSchema } from "./notification-input.js";

describe("notification input", () => {
  it("accepts one page of positive integer IDs", () => {
    expect(notificationReadSchema.parse({ ids: [1, 2] })).toEqual({
      ids: [1, 2],
    });
    for (const ids of [[], [0], [1.5], ["1"], Array(21).fill(1), "1"])
      expect(notificationReadSchema.safeParse({ ids }).success).toBe(false);
  });

  it("accepts exactly one full page of IDs", () => {
    const page = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(notificationReadSchema.parse({ ids: page })).toEqual({ ids: page });
    expect(
      notificationReadSchema.safeParse({ ids: [...page, 21] }).success,
    ).toBe(false);
  });
});
