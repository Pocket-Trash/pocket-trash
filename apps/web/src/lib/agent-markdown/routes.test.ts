import { describe, expect, it, vi } from "vitest";

vi.mock("@/env/client", () => ({
  clientEnv: { VITE_API_URL: "https://api.example.test" },
}));

import { getRouter } from "@/router";
import { markdownPages } from "./pages";

/** Public pages whose Markdown a later ticket adds. Agents get signed-out HTML until then. */
const pending: Record<string, string[]> = {
  "ENG-747 trends": ["/trends", "/users/$username/trends"],
  "ENG-749 catalog": [
    "/makers/",
    "/makers/$slug",
    "/materials/",
    "/materials/$materialSlug",
    "/materials/$materialSlug_/$materialSpecificSlug",
    "/products/",
    "/products/$productTypeSlug/$productSlug",
  ],
  "ENG-750 community": [
    "/collections/",
    "/collections/$userId",
    "/collections_/$userId/$collectionId",
    "/collections_/$userId/$collectionId_/$collectionItemId",
    "/users/$username_",
  ],
  "ENG-751 resources and search": [
    "/resources/",
    "/resources/$resourceId",
    "/search",
  ],
};

/** Routes with no Markdown, because they are layouts, need a session or are forms. */
const excluded = [
  // Layouts.
  "__root__",
  "/admin",
  "/feedback",
  "/resources",
  "/user",
  // Sign-in and account flows.
  "/account-erased",
  "/account-erasure",
  "/sign-in/$",
  "/sign-up/$",
  // Signed-in or staff pages outside /user and /admin.
  "/notifications",
  "/feedback/",
  "/feedback/completed",
  "/feedback/my-requests",
  "/feedback/new",
  // Forms.
  "/collections/add",
  "/collections/edit/$collectionItemId",
  "/products/add",
  "/products/$productTypeSlug/$productSlug_/edit",
  "/resources/add",
  "/resources/$resourceId_/edit",
  "/resources/$resourceId_/versions/new",
  // Staff pages.
  "/admin/",
  "/admin/account-erasure",
  "/admin/audit",
  "/admin/audit/export",
  "/admin/config/",
  "/admin/config/products",
  "/admin/config/trends",
  "/admin/feedback/",
  "/admin/feedback/archive",
  "/admin/feedback/planned",
  "/admin/feedback/requests",
  "/admin/makers/",
  "/admin/makers/$makerId/edit",
  "/admin/makers/add",
  "/admin/materials/",
  "/admin/materials/$materialId/edit",
  "/admin/materials/add",
  "/admin/notifications/feedback",
  "/admin/notifications/resources",
  "/admin/notifications/send",
  "/admin/settings/",
  "/admin/settings/feature-flags",
  "/admin/slider-magnet-presets",
  "/admin/trash/",
  "/admin/trash/catalog-images",
  "/admin/trash/resources",
  "/admin/users",
  // Signed-in user pages.
  "/user/",
  "/user/account",
  "/user/api-keys",
  "/user/collections",
  "/user/collections_/$collectionId",
  "/user/collections_/$collectionId_/edit",
  "/user/collections_/add",
  "/user/notifications",
  "/user/resources",
  "/user/resources_/trash",
  "/user/settings/beta-features",
  "/user/settings_",
  "/user/trends",
];

describe("agent Markdown routes", () => {
  const routeIds = Object.keys(getRouter().routesById).sort();
  const listed = [
    ...Object.keys(markdownPages),
    ...Object.values(pending).flat(),
    ...excluded,
  ];

  it("gives every route Markdown, a pending ticket or a named exclusion", () => {
    expect(routeIds.filter((id) => !listed.includes(id))).toEqual([]);
  });

  it("lists each route once and only routes that exist", () => {
    expect(listed.filter((id) => !routeIds.includes(id))).toEqual([]);
    expect(listed.length).toBe(new Set(listed).size);
  });
});
