import type {
  CatalogImage,
  UploadActor,
  UserCollectionItem,
} from "@package/services";

/** Staff actor whose token reaches the user routes. */
export const staff: UploadActor = { clerkId: "user_staff", role: "admin" };

/**
 * Builds one stored image.
 *
 * @param id - Image ID.
 * @param deletedByClerkId - Staff member who deleted it, if deleted.
 * @returns A stored image with storage and account fields.
 */
export function image(
  id: number,
  deletedByClerkId: string | null = null,
): CatalogImage {
  return {
    contentType: "image/webp",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    deletedAt: deletedByClerkId ? new Date("2026-02-01T00:00:00.000Z") : null,
    deletedByClerkId,
    deletedByRole: deletedByClerkId ? "admin" : null,
    fileName: `${id}.webp`,
    id,
    objectPath: `images/user_owner/${id}.webp`,
    position: id,
    size: 100,
    url: `https://cdn.example/${id}.webp`,
  };
}

/** An owned item with one staff-uploaded image and one image staff deleted. */
export const item = {
  approvalStatus: "approved",
  bearing: null,
  bearingOverride: null,
  canAdminister: true,
  canEdit: true,
  collectionId: 3,
  collectionIsPrivate: false,
  collectionItemId: 7,
  collectionName: "Desk",
  compatibleButtonId: null,
  compatibleButtonName: null,
  currentlyOwned: false,
  description: null,
  descriptionOverride: null,
  displayName: "Daily spinner",
  effectiveSliderSetup: null,
  finishOption: null,
  imageCount: 2,
  images: [image(1), image(2, "user_staff")],
  includedInsert: null,
  includedPlate: null,
  installedButtonId: null,
  installedInsertId: null,
  installedOnSliderId: null,
  installedPlateId: null,
  isAdminPrivate: false,
  isPrivate: false,
  makerId: 1,
  makerName: "Maker",
  makerSlug: "maker",
  makerUrl: null,
  materials: [],
  metadata: {
    notes: [
      {
        content: "Smooth spin",
        id: "n1",
        isPublic: false,
        name: "Feel",
        position: 0,
      },
    ],
    pricePaid: { amountMinor: 4500, currencyCode: "CAD", isPublic: false },
    statuses: { private: ["want_to_sell"], public: ["favorite"] },
  },
  name: "Spinner",
  ownerClerkId: "user_owner",
  ownerImageUrl: null,
  ownerIsProfilePublic: false,
  ownerUserId: 9,
  ownerUsername: "owner",
  ownershipPeriods: [
    {
      effectiveEndDate: null,
      effectiveStartDate: "2026-01-01",
      endedRecordedAt: null,
      entryReason: "unknown",
      exitReason: null,
      id: 4,
      startDateImputed: true,
      startedRecordedAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    },
  ],
  productId: 5,
  productImages: [],
  productSlug: "spinner",
  productTypeId: 2,
  productTypeName: "Spinner",
  productTypeSlug: "spinner",
  savedIsPrivate: true,
  sourceProductFinishOptionId: 11,
} as unknown as UserCollectionItem;

/** A product owned by another user, with one live and one deleted image. */
export const product = {
  aliases: [],
  approvalStatus: "approved",
  bearing: null,
  buttonDiameter: null,
  clickCount: null,
  compatibleButtonId: null,
  compatibleButtonName: null,
  compatibleParts: [],
  compatiblePens: [],
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  description: null,
  diameter: null,
  finishOptions: [],
  id: 5,
  images: [image(3), image(4, "user_staff")],
  includedInsert: null,
  includedPlate: null,
  isPrivate: false,
  length: null,
  magnetLayout: null,
  makerId: 1,
  makerName: "Maker",
  makerSlug: "maker",
  materials: [],
  name: "Spinner",
  ownerClerkId: "user_owner",
  productLinks: [],
  productTypeId: 2,
  productTypeName: "Spinner",
  productTypeSlug: "spinner",
  refillCompatibility: [],
  refillModel: null,
  refillOfferings: [],
  slug: "spinner",
  spinDiameter: null,
  thickness: null,
  thicknessWithButton: null,
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  usesInserts: null,
  weight: null,
  width: null,
};
