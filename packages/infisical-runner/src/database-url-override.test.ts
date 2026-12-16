import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyLocalDatabaseUrl,
  getUrlInitials,
} from "./database-url-override.js";

/** Temporary directories removed after each database override test. */
const temporaryDirectories: string[] = [];

/**
 * Creates a temporary environment file for a database override test.
 *
 * @param contents - Environment file contents.
 * @returns The temporary file path.
 * @throws When the temporary directory or file cannot be created.
 */
function createEnvFile(contents: string): string {
  const directory = mkdtempSync(join(tmpdir(), "database-url-override-"));
  temporaryDirectories.push(directory);
  const filePath = join(directory, ".env.local");
  writeFileSync(filePath, contents);
  return filePath;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe("getUrlInitials", () => {
  it("returns no selector when no file configures one", () => {
    const filePath = createEnvFile("DATABASE_URL_INITIALS=RA\n");

    expect(getUrlInitials(["/missing/.env.local", filePath])).toBeUndefined();
  });

  it("rejects invalid initials", () => {
    const filePath = createEnvFile("URL_INITIALS=R-A\n");

    expect(() => getUrlInitials([filePath])).toThrow(
      "must contain only letters and numbers",
    );
  });

  it("uses the root .env when .env.local has no selector", () => {
    const localFilePath = createEnvFile("SITE_URL=http://localhost\n");
    const envFilePath = createEnvFile("URL_INITIALS=RA\n");

    expect(getUrlInitials([localFilePath, envFilePath])).toBe("RA");
  });

  it("prefers root .env.local over root .env", () => {
    const localFilePath = createEnvFile("URL_INITIALS=RA\n");
    const envFilePath = createEnvFile("URL_INITIALS=RB\n");

    expect(getUrlInitials([localFilePath, envFilePath])).toBe("RA");
  });
});

describe("applyLocalDatabaseUrl", () => {
  it("replaces the injected URL with the default local database", () => {
    const environment = { DATABASE_URL: "postgresql://example.com/neondb" };

    expect(applyLocalDatabaseUrl([], environment)).toBe("pocket_trash");
    expect(environment).toEqual({
      DATABASE_URL:
        "postgresql://postgres:pocket_trash@127.0.0.1:4010/pocket_trash",
    });
  });

  it("selects a separate database and exports the normalized selector", () => {
    const environment: NodeJS.ProcessEnv = {};

    applyLocalDatabaseUrl(
      [createEnvFile("URL_INITIALS=eng500\n")],
      environment,
    );

    expect(environment).toEqual({
      DATABASE_URL:
        "postgresql://postgres:pocket_trash@127.0.0.1:4010/pocket_trash_eng500",
      URL_INITIALS: "ENG500",
    });
  });
});
