import { describe, expect, it } from "vitest";
import { parseNotificationsPage } from "./notifications";

describe("notification request validation", () => {
  it("accepts positive page numbers only", () => {
    expect(parseNotificationsPage({ page: 3 })).toEqual({ page: 3 });
    for (const page of [0, -1, 1.5, "2", Number.NaN, undefined])
      expect(() => parseNotificationsPage({ page })).toThrow();
    expect(() => parseNotificationsPage(null)).toThrow();
  });
});
