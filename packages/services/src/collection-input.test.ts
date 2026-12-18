import { describe, expect, it } from "vitest";
import {
  collectionDeletionSchema,
  collectionEditSchema,
  collectionItemDeletionSchema,
  collectionWriteSchema,
  toCollectionItemUpdate,
} from "./collection-input.js";

describe("collection writes", () => {
  it("requires explicit deletion acknowledgement and bounds staff reasons", () => {
    for (const [schema, ids] of [
      [
        collectionDeletionSchema,
        { collectionId: 1000, destinationCollectionId: null },
      ],
      [collectionItemDeletionSchema, { collectionItemId: 1000 }],
    ] as const) {
      expect(schema.safeParse(ids).success).toBe(false);
      expect(schema.safeParse({ ...ids, confirmed: false }).success).toBe(
        false,
      );
      expect(
        schema.safeParse({ ...ids, confirmed: true, reason: "x".repeat(1001) })
          .success,
      ).toBe(false);
      expect(
        schema.parse({ ...ids, confirmed: true, reason: "  Owner request  " })
          .reason,
      ).toBe("Owner request");
    }
  });
  it("accepts the null description sent by the combined collection flow", () => {
    const result = collectionWriteSchema.safeParse({
      description: null,
      isPrivate: true,
      name: "New collection",
      summary: null,
    });

    expect(result.success).toBe(true);
  });

  it("accepts bounded summaries and descriptions", () => {
    const input = {
      isPrivate: true,
      name: "New collection",
    };

    expect(
      collectionWriteSchema.safeParse({
        ...input,
        description: "d".repeat(5000),
        summary: "s".repeat(200),
      }).success,
    ).toBe(true);
    expect(
      collectionWriteSchema.safeParse({
        ...input,
        description: "d".repeat(5001),
        summary: "short",
      }).success,
    ).toBe(false);
    expect(
      collectionWriteSchema.safeParse({
        ...input,
        description: "short",
        summary: "s".repeat(201),
      }).success,
    ).toBe(false);
  });
});

describe("collection item updates", () => {
  it("keeps an omitted finish omitted and passes null through", () => {
    /**
     * Parses and maps one spinner edit with the given finish fields.
     *
     * @param finishes - Finish fields for the item and its installed button.
     * @returns The service input.
     */
    const update = (finishes: object) =>
      toCollectionItemUpdate(
        collectionEditSchema.parse({
          bearing: "",
          collectionItemId: 42,
          description: "",
          displayName: "Spinner",
          installedButton: { collectionItemId: 20, ...finishes },
          ...finishes,
        }),
      );

    const kept = update({});
    expect(kept.customFinish).toBeUndefined();
    expect(kept.finishOptionId).toBeUndefined();
    expect(kept.installedButton?.customFinish).toBeUndefined();
    expect(kept.installedButton?.finishOptionId).toBeUndefined();

    const cleared = update({ customFinish: null, finishOptionId: null });
    expect(cleared).toMatchObject({
      customFinish: null,
      finishOptionId: null,
      installedButton: { customFinish: null, finishOptionId: null },
    });
  });
});
