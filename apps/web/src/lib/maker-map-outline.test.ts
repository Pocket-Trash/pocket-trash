import { describe, expect, it } from "vitest";
import world from "@/maps/world.svg?raw";
import { NORTH_Y, WORLD_HEIGHT, WORLD_WIDTH } from "./maker-map-projection";

describe("world outline", () => {
  it("has land, lakes and borders cropped to the projection constants", () => {
    const symbols = [
      ...world.matchAll(/<symbol id="([^"]+)" viewBox="([^"]+)"/g),
    ];
    expect(symbols.map(([, id]) => id)).toEqual([
      "world-land",
      "world-lakes",
      "world-borders",
    ]);
    for (const [, , viewBox] of symbols)
      expect(viewBox).toBe(`0 ${NORTH_Y} ${WORLD_WIDTH} ${WORLD_HEIGHT}`);
  });

  it("carries no colours, so both themes can style it", () => {
    expect(world).not.toMatch(/fill=|stroke=|#[0-9a-f]{3,6}\b/i);
  });
});
