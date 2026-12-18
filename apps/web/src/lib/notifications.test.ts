import { notificationPageSize } from "@package/services";
import { describe, expect, it } from "vitest";
import { parseNotificationIds, parseNotificationsPage } from "./notifications";

describe("notification request validation", () => {
  it("accepts positive page numbers only", () => {
    expect(parseNotificationsPage({ page: 3 })).toEqual({ page: 3 });
    for (const page of [0, -1, 1.5, "2", Number.NaN, undefined])
      expect(() => parseNotificationsPage({ page })).toThrow();
    expect(() => parseNotificationsPage(null)).toThrow();
  });

  it("accepts one page of positive integer IDs", () => {
    expect(parseNotificationIds({ ids: [1, 2] })).toEqual({ ids: [1, 2] });
    for (const ids of [[], [0], [1.5], ["1"], Array(21).fill(1), "1"])
      expect(() => parseNotificationIds({ ids })).toThrow();
  });

  it("accepts exactly one full page of IDs", () => {
    const page = Array.from({ length: notificationPageSize }, (_, i) => i + 1);
    expect(parseNotificationIds({ ids: page })).toEqual({ ids: page });
    expect(() =>
      parseNotificationIds({ ids: [...page, notificationPageSize + 1] }),
    ).toThrow();
  });
});
