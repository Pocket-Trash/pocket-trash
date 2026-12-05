import { afterAll, describe, expect, it, vi } from "vitest";
import { formatRedisEnvDebugValue, parseCommand } from "./cli.js";

vi.hoisted(() => {
  vi.stubEnv("BUNNY_IMAGE_FOLDER_PREFIX", "images/dev");
});

afterAll(() => vi.unstubAllEnvs());

describe("scraper CLI", () => {
  it("parses Railway cron commands", () => {
    expect(parseCommand(["cron:run"])).toEqual({
      type: "cron:run",
    });
  });

  it("keeps historical discovery an explicit source-specific command", () => {
    expect(parseCommand(["backfill", "matthew-martin"])).toEqual({
      type: "backfill",
      source: "matthew-martin",
    });
    expect(parseCommand(["scrape", "matthew-martin"])).toEqual({
      type: "scrape",
      source: "matthew-martin",
    });
    expect(() => parseCommand(["backfill", "autmog"])).toThrow(
      "Unknown scraper command",
    );
  });

  it("parses source scrape commands", () => {
    expect(parseCommand(["scrape", "autmog"])).toEqual({
      source: "autmog",
      type: "scrape",
    });
  });

  it("parses scrape commands without a source as all sources", () => {
    expect(parseCommand(["scrape"])).toEqual({
      type: "scrape:all",
    });
  });

  it("parses source scrape commands with pnpm argument separators", () => {
    expect(parseCommand(["scrape", "--", "autmog"])).toEqual({
      source: "autmog",
      type: "scrape",
    });
  });

  it("rejects removed compact source scrape commands", () => {
    expect(() => parseCommand(["scrape:autmog"])).toThrow(
      "Expected cron:run, scrape, scrape <source>, process:queue, or process:dead-letter.",
    );
  });

  it("parses queue processor commands", () => {
    expect(parseCommand(["process:queue"])).toEqual({
      type: "process:queue",
    });
  });

  it("parses dead-letter processor commands", () => {
    expect(parseCommand(["process:dead-letter"])).toEqual({
      type: "process:dead-letter",
    });
  });

  it("formats Redis env debug values without logging credentials", () => {
    expect(
      formatRedisEnvDebugValue("redis://user:password@example.com:6379/0"),
    ).toEqual({
      length: 40,
      present: true,
      reference: false,
      value: "redis://redacted:redacted@example.com:6379/0",
    });
    const railwayReference = "$" + "{{pocket-trash-queue.REDIS_URL}}";

    expect(formatRedisEnvDebugValue(railwayReference)).toEqual({
      length: railwayReference.length,
      present: true,
      reference: true,
      value: railwayReference,
    });
    expect(formatRedisEnvDebugValue(undefined)).toEqual({
      present: false,
    });
  });
});
