import { describe, expect, it } from "vitest";
import { parseMakerPhone, toMakerPhone } from "./maker-phone";

describe("maker phone numbers", () => {
  it("fills in the country code from the maker's country", () => {
    expect(parseMakerPhone("(604) 555-0142", "CA")).toBe("+16045550142");
  });

  it("keeps a number's own country code", () => {
    expect(parseMakerPhone("+44 20 7946 0958", "CA")).toBe("+442079460958");
  });

  it("refuses a number that is too short", () => {
    expect(() => parseMakerPhone("555 01", "CA")).toThrow(
      "web.admin.makers.phoneInvalid",
    );
  });

  it("refuses an extension, which E.164 can't keep", () => {
    expect(() => parseMakerPhone("+1 604 555 0142 ext. 5", "CA")).toThrow(
      "web.admin.makers.phoneInvalid",
    );
  });

  it("needs a country code when the maker has no country", () => {
    expect(() => parseMakerPhone("604 555 0142", null)).toThrow(
      "web.admin.makers.phoneNeedsCountry",
    );
  });

  it("shows a stored number in international format", () => {
    expect(toMakerPhone("+16045550142")).toEqual({
      display: "+1 604 555 0142",
      e164: "+16045550142",
    });
    expect(toMakerPhone(null)).toBeNull();
  });
});
