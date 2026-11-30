import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import { collectionFixture } from "./catalog-test-fixtures";
import {
  availableOwnedNibs,
  fountainPenItemDefaults,
  fountainPenNibIsCompatible,
  includedNibModelId,
  nibItemDefaults,
  ownedNibBlocksPublication,
} from "./fountain-pen-collection";
import {
  bockNibFixture,
  fountainPenFixture,
  jowoNibFixture,
} from "./fountain-pen-test-fixtures";

/** Required fountain model facts from the shared canonical fixture. */
const fountainModel = fountainPenFixture.fountainPen;
/** Required fixed-material nib facts from the shared fixture. */
const nibModel = bockNibFixture.nib;
assert(fountainModel);
assert(nibModel);
/** Bare section used to prove that the family default is never substituted. */
const bareSection = fountainModel.sectionOptions.find(
  (section) => section.id === 41,
);
assert(bareSection);

describe("owned fountain-pen and nib choices", () => {
  it("ignores standalone owner privacy while preserving item and source-model publication restrictions", () => {
    const nib = {
      ...collectionFixture(900, bockNibFixture, 1013),
      isPrivate: true,
      collectionIsPrivate: true,
      nib: nibItemDefaults(bockNibFixture),
    };
    expect(ownedNibBlocksPublication(nib, [bockNibFixture])).toBe(false);
    expect(
      ownedNibBlocksPublication({ ...nib, isAdminPrivate: true }, [
        bockNibFixture,
      ]),
    ).toBe(true);
    expect(
      ownedNibBlocksPublication({ ...nib, approvalStatus: "pending" }, [
        bockNibFixture,
      ]),
    ).toBe(true);
    expect(
      ownedNibBlocksPublication(nib, [{ ...bockNibFixture, isPrivate: true }]),
    ).toBe(true);
    expect(ownedNibBlocksPublication(nib, [])).toBe(true);
  });

  it("copies included model defaults without creating an owned nib for Default nib", () => {
    expect(fountainPenItemDefaults(fountainPenFixture)).toEqual({
      sectionOptionId: 40,
      finialOptionId: 50,
      nib: { mode: "default", defaultNibWidthId: null },
    });
    const bare = {
      ...fountainPenFixture,
      fountainPen: { ...fountainModel, sectionOptions: [bareSection] },
    };
    expect(fountainPenItemDefaults(bare).nib).toEqual({ mode: "none" });
    expect(
      includedNibModelId(fountainPenFixture, {
        sectionOptionId: 41,
        finialOptionId: null,
        nib: { mode: "none" },
      }),
    ).toBeNull();
    expect(
      includedNibModelId(fountainPenFixture, {
        sectionOptionId: null,
        finialOptionId: null,
        nib: { mode: "none" },
      }),
    ).toBeNull();
  });

  it("copies generic feed/housing defaults while retaining one fixed material-specific model", () => {
    expect(nibItemDefaults(bockNibFixture)).toMatchObject({
      widthId: null,
      feedMaterial: "plastic",
      housingMaterial: "plastic",
      platingStyle: "unplated",
      coatingMetalId: null,
    });
    expect(
      nibItemDefaults({
        ...bockNibFixture,
        nib: {
          ...nibModel,
          defaultFeedMaterial: "ebonite",
          platingStyles: ["full"],
        },
      }),
    ).toMatchObject({
      feedMaterial: "ebonite",
      platingStyle: "full",
      coatingMetalId: 30,
    });
  });

  it("uses declared sections/mounts and requires confirmation for an incompatible section change", () => {
    const value = fountainPenItemDefaults(fountainPenFixture);
    expect(
      fountainPenNibIsCompatible(fountainPenFixture, value, jowoNibFixture),
    ).toBe(true);
    expect(
      fountainPenNibIsCompatible(fountainPenFixture, value, bockNibFixture),
    ).toBe(false);
    expect(
      fountainPenNibIsCompatible(
        fountainPenFixture,
        { ...value, sectionOptionId: 41 },
        bockNibFixture,
      ),
    ).toBe(true);
    expect(
      fountainPenNibIsCompatible(
        fountainPenFixture,
        { ...value, sectionOptionId: null },
        bockNibFixture,
      ),
    ).toBe(false);
    expect(
      fountainPenNibIsCompatible(
        {
          ...fountainPenFixture,
          fountainPen: { ...fountainModel, ownerReplaceableNib: false },
        },
        value,
        jowoNibFixture,
      ),
    ).toBe(false);
    expect(
      fountainPenNibIsCompatible(fountainPenFixture, value, {
        ...bockNibFixture,
        nib: { ...nibModel, manufacturerSizeCode: "#6" },
      }),
    ).toBe(false);
  });

  it("excludes other owners, rejected/sold/departed nibs, and other pens' installations", () => {
    const nib = {
      ...collectionFixture(900, bockNibFixture, 1013),
      nib: nibItemDefaults(bockNibFixture),
    };
    const pen = {
      ...collectionFixture(901, fountainPenFixture, 1003),
      fountainPen: {
        ...fountainPenItemDefaults(fountainPenFixture),
        nib: {
          mode: "owned" as const,
          ownedNibCollectionItemId: 900,
          customizationConfirmed: false,
        },
      },
    };
    expect(availableOwnedNibs([nib], "user_test")).toEqual([nib]);
    expect(availableOwnedNibs([nib], null)).toEqual([]);
    expect(availableOwnedNibs([nib], "other_owner")).toEqual([]);
    expect(
      availableOwnedNibs([{ ...nib, approvalStatus: "rejected" }], "user_test"),
    ).toEqual([]);
    expect(
      availableOwnedNibs([{ ...nib, ownershipPeriods: [] }], "user_test"),
    ).toEqual([]);
    expect(
      availableOwnedNibs(
        [
          {
            ...nib,
            metadata: {
              statuses: { public: [], private: ["sold"] },
              notes: [],
            },
          },
        ],
        "user_test",
      ),
    ).toEqual([]);
    expect(availableOwnedNibs([nib, pen], "user_test")).toEqual([]);
    expect(availableOwnedNibs([nib, pen], "user_test", 901)).toEqual([nib]);
    expect(
      availableOwnedNibs(
        [{ ...nib, privacyInheritedFromItemId: 902 }],
        "user_test",
        901,
      ),
    ).toEqual([]);
  });
});
