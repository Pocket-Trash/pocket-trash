import { esMX as clerkEsMX } from "@clerk/localizations";
import { describe, expect, it } from "vitest";
import { clerkLocalization } from "./clerk-provider";

describe("clerkLocalization", () => {
  it("fills the Spanish API keys panel text Clerk leaves out", () => {
    const localization = clerkLocalization("es-MX");

    expect(localization?.apiKeys?.formTitle).toBe("Agregar nueva clave de API");
    expect(localization?.apiKeys?.revokeConfirmation?.inputLabel).toBe(
      'Escribe "Revocar" para confirmar',
    );
    expect(localization?.userProfile?.apiKeysPage?.title).toBe("Claves de API");
  });

  it("keeps Clerk's own Spanish text for everything else", () => {
    const localization = clerkLocalization("es-MX");

    expect(localization?.signIn).toEqual(clerkEsMX.signIn);
    expect(localization?.userProfile?.navbar).toEqual(
      clerkEsMX.userProfile?.navbar,
    );
  });

  it("leaves English to Clerk's default", () => {
    expect(clerkLocalization("en-US")).toBeUndefined();
  });
});
