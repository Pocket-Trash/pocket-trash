import { describe, expect, it } from "vitest";
import {
  detectMakerLinkKind,
  type MakerLinkKind,
  makerLinkKinds,
  makerLinksSchema,
  makerLinkUrlIssue,
} from "./maker-links";

describe("maker link URLs", () => {
  it.each<[MakerLinkKind, string]>([
    ["website", "https://grimsmo.no/knives"],
    ["instagram", "https://www.instagram.com/grimsmoknives"],
    ["facebook", "https://facebook.com/groups/12345"],
    ["facebook", "https://m.facebook.com/grimsmo"],
    ["facebook", "https://fb.com/grimsmo"],
    ["facebook", "https://fb.me/grimsmo"],
    ["youtube", "https://youtu.be/abc123"],
    ["youtube", "https://www.youtube.com/@grimsmo"],
    ["x", "https://x.com/grimsmo"],
    ["x", "https://twitter.com/grimsmo"],
    ["bluesky", "https://bsky.app/profile/grimsmo.no"],
    ["tiktok", "https://www.tiktok.com/@grimsmo"],
    ["reddit", "https://reddit.com/r/EDC"],
    ["threads", "https://www.threads.net/@grimsmo"],
    ["threads", "https://threads.com/@grimsmo"],
    ["etsy", "https://www.etsy.com/shop/Grimsmo"],
    ["discord", "https://discord.gg/abc"],
    ["discord", "https://discord.com/invite/abc"],
    ["kickstarter", "https://www.kickstarter.com/projects/grimsmo/pen"],
    ["kickstarter", "https://kck.st/abc"],
    ["patreon", "https://patreon.com/grimsmo"],
    ["pinterest", "https://pinterest.com/grimsmo"],
    ["pinterest", "https://www.pinterest.co.uk/grimsmo"],
    ["pinterest", "https://pinterest.ca/grimsmo"],
    ["linkedin", "https://www.linkedin.com/company/grimsmo"],
    // Any subdomain of a kind's own domain.
    ["etsy", "https://harbour.etsy.com"],
    ["linkedin", "https://uk.linkedin.com/company/grimsmo"],
    ["reddit", "https://old.reddit.com/r/EDC"],
    ["tiktok", "https://vm.tiktok.com/abc"],
    ["other", "https://grimsmo.no/press"],
  ])("accepts %s at %s", (kind, url) => {
    expect(makerLinkUrlIssue(kind, url)).toBeNull();
  });

  it.each<[MakerLinkKind, string]>([
    ["instagram", "https://instagram.com.evil.test/grimsmo"],
    ["instagram", "https://evilinstagram.com/grimsmo"],
    ["instagram", "https://instagram.evil.test/grimsmo"],
    ["facebook", "https://instagram.com/grimsmo"],
    ["x", "https://xx.com/grimsmo"],
    ["pinterest", "https://pinterest.evil/grimsmo"],
  ])("refuses %s at another host: %s", (kind, url) => {
    expect(makerLinkUrlIssue(kind, url)).toBe(
      "web.admin.makers.linkHostMismatch",
    );
  });

  it.each([
    ["plain http", "http://grimsmo.no"],
    ["no scheme", "grimsmo.no"],
    ["user info", "https://admin:secret@grimsmo.no"],
    ["a user name", "https://admin@grimsmo.no"],
    ["no dot in the host", "https://localhost"],
    ["over 2048 characters", `https://grimsmo.no/${"a".repeat(2030)}`],
    ["not a URL", "https://"],
    // The database stores the text as typed and requires it to start with https://.
    ["an uppercase scheme", "HTTPS://grimsmo.no"],
    ["one slash", "https:/grimsmo.no"],
    ["no slashes", "https:grimsmo.no"],
  ])("refuses %s", (_, url) => {
    expect(makerLinkUrlIssue("website", url)).toBe(
      "web.admin.makers.linkUrlInvalid",
    );
  });

  it("accepts exactly 2048 characters", () => {
    const url = `https://grimsmo.no/${"a".repeat(2048 - 19)}`;
    expect(url).toHaveLength(2048);
    expect(makerLinkUrlIssue("website", url)).toBeNull();
  });
});

describe("detectMakerLinkKind", () => {
  it.each<[string, MakerLinkKind | null]>([
    ["https://www.instagram.com/grimsmoknives", "instagram"],
    ["https://youtu.be/abc", "youtube"],
    ["https://www.pinterest.de/grimsmo", "pinterest"],
    ["https://harbour.etsy.com", "etsy"],
    ["https://grimsmo.no", null],
    ["not a url", null],
  ])("finds the kind of %s", (url, kind) => {
    expect(detectMakerLinkKind(url)).toBe(kind);
  });

  it("covers every social kind", () => {
    expect(makerLinkKinds).toHaveLength(16);
  });
});

describe("makerLinksSchema", () => {
  /**
   * Lists issue messages and paths from a failed parse.
   *
   * @param input - Raw links.
   * @returns Issue messages with their paths.
   */
  function issues(input: unknown) {
    const result = makerLinksSchema.safeParse(input);
    return result.success
      ? []
      : result.error.issues.map(({ message, path }) => [message, path]);
  }

  it("trims URLs and names and turns a blank name into null", () => {
    expect(
      makerLinksSchema.parse([
        { kind: "instagram", label: "  ", url: " https://instagram.com/a " },
        { kind: "website", label: " Store ", url: "https://a.example" },
      ]),
    ).toEqual([
      { kind: "instagram", label: null, url: "https://instagram.com/a" },
      { kind: "website", label: "Store", url: "https://a.example" },
    ]);
  });

  it("reports URL and name errors on their rows", () => {
    expect(
      issues([
        { kind: "website", label: null, url: "https://a.example" },
        { kind: "instagram", label: null, url: "https://a.example" },
        { kind: "website", label: "x".repeat(81), url: "http://a.example" },
      ]),
    ).toEqual([
      ["web.admin.makers.linkHostMismatch", [1, "url"]],
      ["web.admin.makers.linkNameTooLong", [2, "label"]],
      ["web.admin.makers.linkUrlInvalid", [2, "url"]],
    ]);
  });

  it("marks a repeated URL", () => {
    expect(
      issues([
        { kind: "website", label: null, url: "https://a.example" },
        { kind: "other", label: "Again", url: "https://a.example" },
      ]),
    ).toEqual([["web.admin.makers.linkDuplicate", [1, "url"]]]);
  });

  it("allows 50 links and refuses 51", () => {
    const links = Array.from({ length: 51 }, (_, i) => ({
      kind: "website",
      label: null,
      url: `https://a.example/${i}`,
    }));
    expect(issues(links.slice(0, 50))).toEqual([]);
    expect(issues(links)).toEqual([["web.admin.makers.linksTooMany", []]]);
  });

  it("refuses an unknown kind", () => {
    expect(
      issues([{ kind: "myspace", label: null, url: "https://a.example" }]),
    ).toHaveLength(1);
  });
});
