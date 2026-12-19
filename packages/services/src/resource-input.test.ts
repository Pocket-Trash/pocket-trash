import { describe, expect, it } from "vitest";
import {
  resourceFormInput,
  resourceMutationSchema,
  resourceUpdateSchema,
  resourceUploadSchema,
  resourceVisibilitySchema,
} from "./resource-input.js";

/**
 * Builds a form from field values; arrays become repeated fields.
 *
 * @param fields - Field values by name.
 * @returns The form.
 */
function form(fields: Record<string, string | File | (string | File)[]>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields))
    for (const entry of [value].flat()) data.append(name, entry);
  return data;
}

/**
 * Builds a one-byte file.
 *
 * @param name - File name.
 * @returns The file.
 */
const file = (name: string) => new File(["x"], name, { type: "text/plain" });

describe("resource input", () => {
  it("reads a create form with repeated fields", () => {
    const result = resourceUploadSchema.parse(
      resourceFormInput(
        form({
          categories: ["Guides", "Maps"],
          description: "How to",
          files: file("a.pdf"),
          images: [file("1.png"), file("2.png")],
          name: "Guide",
        }),
      ),
    );
    expect(result.categories).toEqual(["Guides", "Maps"]);
    expect(result.files.map((entry) => entry.name)).toEqual(["a.pdf"]);
    expect(result.images).toHaveLength(2);
  });

  it("rejects a create form with an empty file or no category", () => {
    const base = {
      description: "How to",
      images: file("1.png"),
      name: "Guide",
    };
    expect(
      resourceUploadSchema.safeParse(
        resourceFormInput(
          form({ ...base, categories: "Guides", files: new File([], "a.pdf") }),
        ),
      ).success,
    ).toBe(false);
    expect(
      resourceUploadSchema.safeParse(
        resourceFormInput(form({ ...base, files: file("a.pdf") })),
      ).success,
    ).toBe(false);
  });

  it("drops empty image inputs on update and counts retained images", () => {
    const fields = {
      categories: "Guides",
      description: "How to",
      name: "Guide",
      resourceId: "4",
    };
    const result = resourceUpdateSchema.parse(
      resourceFormInput(
        form({
          ...fields,
          images: new File([], ""),
          retainedImageIds: ["7", "8"],
        }),
      ),
    );
    expect(result).toMatchObject({
      images: [],
      reason: undefined,
      resourceId: 4,
      retainedImageIds: [7, 8],
    });
    expect(
      resourceUpdateSchema.safeParse(resourceFormInput(form(fields))).success,
    ).toBe(false);
  });

  it("treats a blank reason as none and rejects whitespace", () => {
    expect(resourceMutationSchema.parse({ reason: "", resourceId: 3 })).toEqual(
      { reason: undefined, resourceId: 3 },
    );
    expect(
      resourceVisibilitySchema.parse({
        isPublic: true,
        reason: " Fixed ",
        resourceId: 3,
      }),
    ).toEqual({ isPublic: true, reason: "Fixed", resourceId: 3 });
    expect(
      resourceMutationSchema.safeParse({ reason: "  ", resourceId: 3 }).success,
    ).toBe(false);
    expect(
      resourceMutationSchema.safeParse({
        reason: "x".repeat(1001),
        resourceId: 3,
      }).success,
    ).toBe(false);
  });
});
