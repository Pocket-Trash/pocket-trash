import { describe, expect, it } from "vitest";
import { formatMakerAddress } from "./maker-location";

describe("formatMakerAddress", () => {
  it("joins the parts with a localized country name", () => {
    const location = {
      city: "Vancouver",
      countryCode: "CA",
      latitude: 49.28,
      longitude: -123.12,
      postalCode: null,
      region: "British Columbia",
      street: null,
    };
    expect(formatMakerAddress(location, "en-US")).toBe(
      "Vancouver, British Columbia, Canada",
    );
    expect(formatMakerAddress(location, "es-MX")).toBe(
      "Vancouver, British Columbia, Canadá",
    );
  });
});
