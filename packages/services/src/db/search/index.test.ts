import type { Database } from "@package/database";
import { describe, expect, it, vi } from "vitest";
import { createSearchService, parseSearchHighlight } from "./index.js";

describe("public search", () => {
  it("turns database match markers into plain structured segments", () => {
    expect(parseSearchHighlight("A \uE000safe <mark>\uE001 result")).toEqual([
      { matched: false, text: "A " },
      { matched: true, text: "safe <mark>" },
      { matched: false, text: " result" },
    ]);
  });

  it("uses fixed surface limits and maps grouped counts", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            context: "Maker",
            headline: "\uE000Bolt\uE001 pen",
            href: "/products/pens/bolt",
            id: "12",
            imageUrl: null,
            kind: "product",
            parentId: null,
            title: "Bolt pen",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [{ count: "2", group: "products" }] });
    const service = createSearchService({ execute } as unknown as Database);

    await expect(
      service.search({ query: "bolt", surface: "modal" }),
    ).resolves.toEqual({
      counts: {
        all: 2,
        collections: 0,
        makers: 0,
        materials: 0,
        people: 0,
        products: 2,
        resources: 0,
      },
      items: [
        {
          context: "Maker",
          highlights: [
            { matched: true, text: "Bolt" },
            { matched: false, text: " pen" },
          ],
          href: "/products/pens/bolt",
          id: 12,
          kind: "product",
          title: "Bolt pen",
        },
      ],
      page: 1,
      pageSize: 7,
      total: 2,
    });
  });

  it("does not query for fewer than two characters", async () => {
    const execute = vi.fn();
    const service = createSearchService({ execute } as unknown as Database);
    await expect(
      service.search({ query: "a", surface: "page" }),
    ).resolves.toMatchObject({ items: [], pageSize: 10, total: 0 });
    expect(execute).not.toHaveBeenCalled();
  });

  it("returns every ranked directory match without pagination", async () => {
    const execute = vi
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const service = createSearchService({ execute } as unknown as Database);

    await expect(
      service.search({
        group: "makers",
        page: 9,
        query: "maker",
        surface: "directory",
      }),
    ).resolves.toMatchObject({ page: 1, pageSize: 0 });
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("signs stored images and leaves other image links unchanged", async () => {
    const row = {
      context: null,
      headline: "Bolt",
      href: "/products/pens/bolt",
      kind: "product",
      ownerIsProfilePublic: null,
      parentId: null,
      title: "Bolt",
    };
    const execute = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          {
            ...row,
            id: "1",
            imageUrl:
              "https://cdn.example.test/images/products/1/a%20b.jpg?format=webp&quality=85",
          },
          { ...row, id: "2", imageUrl: "https://img.clerk.com/eyJhbGciOi" },
          {
            ...row,
            id: "3",
            imageUrl: "https://cdn.example.test/assets/static/no-image.png",
          },
        ],
      })
      .mockResolvedValueOnce({ rows: [] });
    const signImage = vi.fn(
      async (objectPath: string) =>
        `https://cdn.example.test/${objectPath}?token=t&expires=9&token_ignore_params=true`,
    );
    const service = createSearchService(
      { execute } as unknown as Database,
      signImage,
    );

    const { items } = await service.search({ query: "bolt", surface: "page" });

    expect(signImage).toHaveBeenCalledExactlyOnceWith(
      "images/products/1/a b.jpg",
    );
    expect(items.map((item) => item.imageUrl)).toEqual([
      "https://cdn.example.test/images/products/1/a%20b.jpg?token=t&expires=9&token_ignore_params=true&format=webp&quality=85",
      "https://img.clerk.com/eyJhbGciOi",
      "https://cdn.example.test/assets/static/no-image.png",
    ]);
  });

  it("passes unparseable links through and skips signing for the directory", async () => {
    const row = {
      context: null,
      headline: "Bolt",
      href: "/products/pens/bolt",
      id: "1",
      kind: "product",
      ownerIsProfilePublic: null,
      parentId: null,
      title: "Bolt",
    };
    const stored = "https://cdn.example.test/images/products/1/a.jpg";
    const execute = vi
      .fn()
      .mockResolvedValueOnce({
        rows: [
          { ...row, imageUrl: "not a url" },
          { ...row, imageUrl: "https://cdn.example.test/images/%zz.jpg" },
        ],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ ...row, imageUrl: stored }] })
      .mockResolvedValueOnce({ rows: [] });
    const signImage = vi.fn(async () => "https://cdn.example.test/signed");
    const service = createSearchService(
      { execute } as unknown as Database,
      signImage,
    );

    const page = await service.search({ query: "bolt", surface: "page" });
    expect(page.items.map((item) => item.imageUrl)).toEqual([
      "not a url",
      "https://cdn.example.test/images/%zz.jpg",
    ]);
    const directory = await service.search({
      query: "bolt",
      surface: "directory",
    });
    expect(directory.items[0]?.imageUrl).toBe(stored);
    expect(signImage).not.toHaveBeenCalled();
  });
});
