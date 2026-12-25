import { describe, expect, it } from "vitest";
import { z } from "zod";
import { countryCodes, makerAddressFields } from "./maker-location.js";

describe("countryCodes", () => {
  it("lists only countries Nominatim can search", () => {
    expect(countryCodes).toHaveLength(217);
    expect(countryCodes).toEqual([...countryCodes].sort());
    expect(countryCodes).toEqual(expect.arrayContaining(["CN", "NO", "US"]));
    for (const territory of ["HK", "MO", "PR", "GU", "RE"])
      expect(countryCodes).not.toContain(territory);
  });

  it("rejects a territory Nominatim files under its parent", () => {
    const schema = z.object(makerAddressFields);
    const address = {
      city: "San Juan",
      postalCode: "",
      region: "",
      street: "",
    };
    expect(schema.safeParse({ ...address, countryCode: "PR" }).success).toBe(
      false,
    );
    expect(schema.safeParse({ ...address, countryCode: "US" }).success).toBe(
      true,
    );
  });
});
