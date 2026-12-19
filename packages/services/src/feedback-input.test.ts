import { schema } from "@package/database";
import { describe, expect, it } from "vitest";
import {
  feedbackInputCategories,
  feedbackSubmitSchema,
  feedbackTitleSchema,
} from "./feedback-input.js";

describe("feedback input", () => {
  it("offers every category the database accepts", () => {
    expect([...feedbackInputCategories].sort()).toEqual(
      [...schema.feedbackCategories].sort(),
    );
  });

  it("trims fields and drops an empty category", () => {
    expect(
      feedbackSubmitSchema.parse({
        category: "",
        description: "  Useful details  ",
        title: "  Better search  ",
      }),
    ).toEqual({
      category: undefined,
      description: "Useful details",
      title: "Better search",
    });
  });

  it("rejects bad fields with the generic feedback error", () => {
    for (const input of [
      { category: "other", description: "Details", title: "Search" },
      { description: "Details", title: "   " },
      { description: "x".repeat(5001), title: "Search" },
      { description: "Details", title: "x".repeat(121) },
      null,
    ]) {
      const result = feedbackSubmitSchema.safeParse(input);
      expect(result.error?.issues[0]?.message).toBe("web.feedback.new.failure");
    }
    expect(feedbackTitleSchema.safeParse({ title: "" }).success).toBe(false);
  });
});
