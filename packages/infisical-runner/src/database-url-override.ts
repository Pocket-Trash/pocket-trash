import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

/** The allowed format for a local database selector. */
const urlInitialsPattern = /^[A-Z0-9]+$/;

/**
 * Finds the first configured local database selector.
 *
 * @param filePaths - Environment files to inspect in precedence order.
 * @returns The normalized selector, or `undefined` when none is configured.
 * @throws When an environment file cannot be read or parsed.
 * @throws When the selector is invalid.
 */
export function getUrlInitials(
  filePaths: readonly string[],
): string | undefined {
  for (const filePath of filePaths) {
    if (!existsSync(filePath)) {
      continue;
    }

    const { URL_INITIALS: configuredInitials } = parseEnv(
      readFileSync(filePath, "utf8"),
    );

    if (configuredInitials === undefined) {
      continue;
    }

    const initials = configuredInitials.trim().toUpperCase();

    if (!initials || !urlInitialsPattern.test(initials)) {
      throw new Error(
        `URL_INITIALS in ${filePath} must contain only letters and numbers.`,
      );
    }

    return initials;
  }

  return undefined;
}

/**
 * Points an environment at its local development database.
 *
 * The password is public: the database listens only on loopback and must not
 * hold real data.
 *
 * @param filePaths - Environment files to inspect in precedence order.
 * @param environment - Environment to mutate.
 * @returns The selected database name.
 * @throws When selector discovery fails validation or file access.
 */
export function applyLocalDatabaseUrl(
  filePaths: readonly string[],
  environment: NodeJS.ProcessEnv = process.env,
): string {
  const initials = getUrlInitials(filePaths);
  const database = initials
    ? `pocket_trash_${initials.toLowerCase()}`
    : "pocket_trash";
  environment.DATABASE_URL = `postgresql://postgres:pocket_trash@127.0.0.1:4010/${database}`;
  if (initials) {
    environment.URL_INITIALS = initials;
  }
  return database;
}
