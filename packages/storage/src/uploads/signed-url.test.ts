import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { imageDeliveryUrl } from "../images/delivery-url.js";
import { signImageUrl, signResourceUrl } from "./signed-url.js";

/** Fixed signing input with a known expiry. */
const input = {
  cdnBaseUrl: "https://cdn.example.test",
  expiresAt: 2_000_000_000,
  objectPath: "images/products/1/photo.jpg",
  tokenKey: "key",
};

/**
 * Builds a Bunny HS256 token from the documented advanced-token formula.
 *
 * @param message - Path, expiry, and signed parameters.
 * @returns Token query value.
 */
function bunnyToken(message: string) {
  return `HS256-${createHmac("sha256", "key").update(message).digest("base64url")}`;
}

describe("signImageUrl", () => {
  it("signs token_ignore_params=true and puts it in the link", async () => {
    const url = new URL(await signImageUrl(input));
    expect(url.searchParams.get("token_ignore_params")).toBe("true");
    expect(url.searchParams.get("expires")).toBe("2000000000");
    expect(url.searchParams.get("token")).toBe(
      bunnyToken(
        "/images/products/1/photo.jpg2000000000token_ignore_params=true",
      ),
    );
  });

  it("keeps the token when delivery parameters are added after signing", async () => {
    const signed = await signImageUrl(input);
    const delivered = new URL(imageDeliveryUrl(signed, 500));
    expect(delivered.searchParams.get("token")).toBe(
      new URL(signed).searchParams.get("token"),
    );
    expect(delivered.searchParams.get("width")).toBe("500");
  });

  it("expires image links after 120 seconds by default", async () => {
    const before = Math.floor(Date.now() / 1000);
    const url = new URL(await signImageUrl({ ...input, expiresAt: undefined }));
    expect(
      Number(url.searchParams.get("expires")) - before,
    ).toBeGreaterThanOrEqual(120);
    expect(
      Number(url.searchParams.get("expires")) - before,
    ).toBeLessThanOrEqual(121);
  });
});

describe("signResourceUrl", () => {
  it("keeps the file signature without signed parameters", async () => {
    const url = new URL(await signResourceUrl(input));
    expect(url.searchParams.has("token_ignore_params")).toBe(false);
    expect(url.searchParams.get("token")).toBe(
      bunnyToken("/images/products/1/photo.jpg2000000000"),
    );
  });
});
